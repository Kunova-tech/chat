package app.chat.identity.internal;

import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.identity.UserEvents.UserDeleted;
import app.chat.identity.internal.AdminDtos.Application;
import app.chat.identity.internal.AdminDtos.Approved;
import app.chat.identity.internal.AdminDtos.Employee;
import app.chat.identity.internal.AdminDtos.EmployeeMail;
import app.chat.identity.internal.AdminDtos.MailResult;
import app.chat.identity.internal.UserTokenRepository.Purpose;
import app.chat.shared.mail.MailMessage;
import app.chat.shared.web.ApiException;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 公司管理后台：管理员只看、只改自己公司的申请和员工。
 * - 申请：批准、拒绝、修改都先锁住申请那一行（UserRepository.lockPending），连点两次批准只有第一次成功、只发一封邮件。
 * - 员工：能用的和停用的账号（不含等审核、被拒的）。改之前先锁住这一行（UserRepository.lockEmployee）；
 *   别家公司的、等审核的、被拒的 id 一律 404 employee_not_found。停用会马上退出这个人所有设备、断开 WebSocket。
 * 邮件等事务提交以后才发：事务回滚了就不会把一个没开通的账号的设密码链接发出去。
 */
@Service
class AdminService {

    private static final List<AccountStatus> EMPLOYEE_STATUSES = List.of(AccountStatus.active, AccountStatus.disabled);

    /** 删除了的员工在消息、成员列表里显示的名字。 */
    static final String DELETED_NAME = "Deleted user";

    private final AdminAccess access;
    private final UserRepository users;
    private final UserTokenRepository tokens;
    private final AccessRevoker revoker;
    private final AuthEmails authEmails;
    private final AccountEmails accountEmails;
    private final AdminActions actions;
    private final AdminMail mail;
    private final AvatarService avatars;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    AdminService(AdminAccess access, UserRepository users, UserTokenRepository tokens, AccessRevoker revoker,
                 AuthEmails authEmails, AccountEmails accountEmails, AdminActions actions, AdminMail mail,
                 AvatarService avatars, ApplicationEventPublisher events, TransactionTemplate tx) {
        this.access = access;
        this.users = users;
        this.tokens = tokens;
        this.revoker = revoker;
        this.authEmails = authEmails;
        this.accountEmails = accountEmails;
        this.actions = actions;
        this.mail = mail;
        this.avatars = avatars;
        this.events = events;
        this.tx = tx;
    }

    // ---- 申请 ----

    /** 本公司等审核的申请，先申请的在前。 */
    List<Application> applications(UUID actorId) {
        var companyId = access.requireSuperadmin(actorId);
        return users.findByCompany(companyId, List.of(AccountStatus.pending)).stream()
            .map(AdminService::application)
            .toList();
    }

    /** 批准前改真名和邮箱（不填的不改）。邮箱和本公司别的账号或申请（被拒的不算）重了：409 email_taken。 */
    Application edit(UUID actorId, UUID applicationId, String displayName, String email) {
        var companyId = access.requireSuperadmin(actorId);
        try {
            var updated = tx.execute(status -> {
                var user = users.lockPending(companyId, applicationId).orElseThrow(AdminService::applicationNotFound);
                var name = displayName == null ? user.displayName() : displayName;
                var mail = email == null ? user.email() : AccountService.normalizeEmail(email);
                var other = users.findInCompanyByEmail(companyId, mail);
                if (other.isPresent() && !other.get().id().equals(user.id())) {
                    throw emailTaken();
                }
                users.updateApplicant(user.id(), name, mail);
                actions.record(companyId, actorId, user.id(), "edit_application");
                return users.findById(user.id()).orElseThrow();
            });
            return application(updated);
        } catch (DuplicateKeyException e) {
            // 同时有人用这个邮箱申请了
            throw emailTaken();
        }
    }

    /**
     * 批准：账号能用、没有密码、没有用户名（他用邮箱登录）；发一个设密码链接（存哈希，72 小时有效，只能用一次），
     * 这个人没用过的重设密码链接作废。事务提交以后发设密码邮件。
     * 邮件发不出去（发送失败，或者这个收件人这一小时已经收够 5 封）也照样批准，mailSent 为假。
     */
    Approved approve(UUID actorId, UUID applicationId) {
        var companyId = access.requireSuperadmin(actorId);
        var link = tx.execute(status -> {
            var user = users.lockPending(companyId, applicationId).orElseThrow(AdminService::applicationNotFound);
            users.activate(user.id());
            tokens.revoke(user.id(), Purpose.reset_password);
            var token = tokens.issue(user.id(), Purpose.set_password, AccountService.SETUP_TTL);
            actions.record(companyId, actorId, user.id(), "approve");
            return new Link(users.findById(user.id()).orElseThrow(), Purpose.set_password, token);
        });
        boolean sent = mail.sendIfAllowed(() -> linkMail(link));
        return new Approved(link.user().id(), sent);
    }

    /** 拒绝：状态变成 rejected，不发邮件。被拒的邮箱可以重新申请（是新的一行）。 */
    void reject(UUID actorId, UUID applicationId) {
        var companyId = access.requireSuperadmin(actorId);
        tx.executeWithoutResult(status -> {
            var user = users.lockPending(companyId, applicationId).orElseThrow(AdminService::applicationNotFound);
            users.setStatus(user.id(), AccountStatus.rejected);
            actions.record(companyId, actorId, user.id(), "reject");
        });
    }

    // ---- 员工 ----

    /** 本公司的员工（能用的和停用的），先建的在前。 */
    List<Employee> employees(UUID actorId) {
        var companyId = access.requireSuperadmin(actorId);
        return users.findByCompany(companyId, EMPLOYEE_STATUSES).stream().map(AdminService::employee).toList();
    }

    /**
     * 改真名（名字自己不能改，只有管理员能改）。名字真的变了才记操作、
     * 发布 ProfileChanged（事务提交以后）：同团队的人收到 user.updated，本人的设备收到 me.updated。
     */
    Employee rename(UUID actorId, UUID employeeId, String displayName) {
        var companyId = access.requireSuperadmin(actorId);
        var before = tx.execute(status -> {
            var user = lockEmployee(companyId, employeeId);
            if (!user.displayName().equals(displayName)) {
                users.rename(user.id(), displayName);
                actions.record(companyId, actorId, user.id(), "rename");
            }
            return user;
        });
        var after = users.findById(employeeId).orElseThrow();
        if (!before.displayName().equals(after.displayName())) {
            events.publishEvent(new ProfileChanged(after.id(), after.displayName(), after.locale(), after.theme(), true,
                AvatarService.url(after.id(), after.avatarKey()), false, false));
        }
        return employee(after);
    }

    /**
     * 改资料卡上的部门、职位、电话（三项一起交，空的是清空）。真的变了才记操作 edit_profile、
     * 发布 ProfileChanged（detailsChanged）：在线的同事收到 user.updated，本人的设备收到 me.updated。
     */
    Employee editProfile(UUID actorId, UUID employeeId, String department, String jobTitle, String phone) {
        var companyId = access.requireSuperadmin(actorId);
        var newDepartment = Dtos.emptyToNull(department);
        var newJobTitle = Dtos.emptyToNull(jobTitle);
        var newPhone = Dtos.emptyToNull(phone);
        var changed = tx.execute(status -> {
            var user = lockEmployee(companyId, employeeId);
            if (Objects.equals(user.department(), newDepartment) && Objects.equals(user.jobTitle(), newJobTitle)
                && Objects.equals(user.phone(), newPhone)) {
                return false;
            }
            users.updateProfile(user.id(), newDepartment, newJobTitle, newPhone);
            actions.record(companyId, actorId, user.id(), "edit_profile");
            return true;
        });
        var after = users.findById(employeeId).orElseThrow();
        if (Boolean.TRUE.equals(changed)) {
            events.publishEvent(new ProfileChanged(after.id(), after.displayName(), after.locale(), after.theme(), false,
                AvatarService.url(after.id(), after.avatarKey()), false, true));
        }
        return employee(after);
    }

    /**
     * 发设置密码链接，事务提交以后发邮件：
     * - 还没设过密码：发新的设密码链接（72 小时），旧链接作废。
     * - 已经设过密码：发重设密码链接（1 小时，和他自己点忘记密码一样），不清掉现在的密码、不踢他下线。
     *   想马上让某人进不来，用停用。
     * 对自己也可以发（和忘记密码一样没有坏处）。停用了的员工：409 employee_disabled（先恢复）。
     */
    MailResult sendPasswordLink(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        var link = tx.execute(status -> {
            var user = lockEmployee(companyId, employeeId);
            if (user.status() == AccountStatus.disabled) {
                throw new ApiException(HttpStatus.CONFLICT, "employee_disabled", "Enable this employee first");
            }
            var purpose = user.passwordHash() == null ? Purpose.set_password : Purpose.reset_password;
            var ttl = purpose == Purpose.set_password ? AccountService.SETUP_TTL : AccountService.RESET_TTL;
            var token = tokens.issue(user.id(), purpose, ttl);
            actions.record(companyId, actorId, user.id(), "send_password_link");
            return new Link(user, purpose, token);
        });
        return new MailResult(mail.sendIfAllowed(() -> linkMail(link)));
    }

    /**
     * 直接添加员工：账号马上能用、没有密码；发一个设密码链接（72 小时、只能用一次），他设好密码就能登录，
     * 第一次进来还要同意隐私政策。邮箱先去空格、转小写。locale 为空当 zh-CN。
     * 邮箱已经是本公司的员工（含停用的）：409 email_taken；有人正在申请：409 application_pending；被拒过的可以添加。
     * 邮件发不出去也照样添加，mailSent 为假（之后在员工列表里点「发设置密码链接」）。
     */
    EmployeeMail addEmployee(UUID actorId, String displayName, String email, String locale) {
        var companyId = access.requireSuperadmin(actorId);
        var address = AccountService.normalizeEmail(email);
        var lang = locale == null || locale.isBlank() ? "zh-CN" : locale;
        try {
            var link = tx.execute(status -> {
                requireEmailFree(companyId, address, null);
                var id = users.insertActive(companyId, address, displayName, lang, null, null);
                var token = tokens.issue(id, Purpose.set_password, AccountService.SETUP_TTL);
                actions.record(companyId, actorId, id, "add_employee");
                return new Link(users.findById(id).orElseThrow(), Purpose.set_password, token);
            });
            boolean sent = mail.sendIfAllowed(() -> linkMail(link));
            return new EmployeeMail(employee(link.user()), sent);
        } catch (DuplicateKeyException e) {
            // 同时有人用这个邮箱申请或添加了
            throw emailTaken();
        }
    }

    /**
     * 改员工的登录邮箱（管理员自己的也可以）。改成现在的邮箱（大小写不同也算）什么都不做，mailSent 为假。
     * - 还没设过密码：设密码链接换到新邮箱（旧链接作废），新邮箱收到新链接。
     * - 设过密码：密码和已登录的设备都不动，没用过的重设密码链接作废；事务提交以后给旧邮箱发通知。
     * 新邮箱的冲突和添加一样：409 email_taken / application_pending。
     */
    EmployeeMail changeEmail(UUID actorId, UUID employeeId, String email) {
        var companyId = access.requireSuperadmin(actorId);
        var address = AccountService.normalizeEmail(email);
        try {
            var result = tx.execute(status -> {
                var user = lockEmployee(companyId, employeeId);
                if (user.email().equals(address)) {
                    return new Changed(user, false, null);
                }
                requireEmailFree(companyId, address, user.id());
                users.setEmail(user.id(), address);
                Link link = null;
                if (user.passwordHash() == null) {
                    // 停用的账号用不了设密码链接（打开就是 410），不发新的、旧的也作废；恢复以后管理员再发
                    if (user.status() == AccountStatus.active) {
                        var token = tokens.issue(user.id(), Purpose.set_password, AccountService.SETUP_TTL);
                        link = new Link(users.findById(user.id()).orElseThrow(), Purpose.set_password, token);
                    } else {
                        tokens.revoke(user.id(), Purpose.set_password);
                    }
                } else {
                    tokens.revoke(user.id(), Purpose.reset_password);
                }
                actions.record(companyId, actorId, user.id(), "change_email");
                return new Changed(user, true, link);
            });
            var after = users.findById(employeeId).orElseThrow();
            if (!result.changed()) {
                return new EmployeeMail(employee(after), false);
            }
            boolean sent = result.link() != null
                ? mail.sendIfAllowed(() -> linkMail(result.link()))
                : mail.sendIfAllowed(() -> accountEmails.emailChanged(result.before(), after.email()));
            return new EmployeeMail(employee(after), sent);
        } catch (DuplicateKeyException e) {
            throw emailTaken();
        }
    }

    /** 事务里改邮箱的结果：改之前的账号、有没有真的改、要发给新邮箱的设密码链接（设过密码的没有）。 */
    private record Changed(UserRow before, boolean changed, Link link) {
        /** before 是整行账号（含密码哈希），万一被打进日志也不输出内容。 */
        @Override
        public String toString() {
            return "Changed[changed=" + changed + "]";
        }
    }

    /** 邮箱在本公司没人用（被拒的不算）：是申请 409 application_pending，是员工 409 email_taken。exceptId 是自己。 */
    private void requireEmailFree(UUID companyId, String address, UUID exceptId) {
        var other = users.findInCompanyByEmail(companyId, address);
        if (other.isPresent() && !other.get().id().equals(exceptId)) {
            throw other.get().status() == AccountStatus.pending ? applicationPending() : emailTaken();
        }
    }

    /**
     * 停用：不能登录，所有设备马上退出、WebSocket 断开、浏览器推送订阅删掉。不能停用自己：409 cannot_target_self。
     * 可以停用别的管理员（以前的平台管理员也一样）；
     * 万一他是最后一个能用的管理员：409 last_superadmin（正常走不到，自己总还在）。
     */
    void disable(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        if (actorId.equals(employeeId)) {
            throw cannotTargetSelf();
        }
        tx.executeWithoutResult(status -> {
            var admins = lockSuperadminsIncluding(companyId, actorId);
            var user = lockEmployee(companyId, employeeId);
            if (user.status() == AccountStatus.active) {
                if (user.superadmin() && admins.size() <= 1) {
                    throw lastSuperadmin();
                }
                users.setStatus(user.id(), AccountStatus.disabled);
                actions.record(companyId, actorId, user.id(), "disable");
            }
            // 已经停用的也再收一次，保证不留连接
            revoker.revoke(user.id());
        });
    }

    /** 恢复：能重新登录（密码还是原来的）。 */
    void enable(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        tx.executeWithoutResult(status -> {
            var user = lockEmployee(companyId, employeeId);
            if (user.status() == AccountStatus.disabled) {
                users.setStatus(user.id(), AccountStatus.active);
                actions.record(companyId, actorId, user.id(), "enable");
            }
        });
    }

    /**
     * 删除员工（能用的、停用的都行），不能撤销。删自己：409 cannot_target_self；最后一个能用的管理员：409 last_superadmin。
     * 那一行留着（消息还引用他），状态改成 deleted：邮箱换成占位地址、名字换成 Deleted user，清掉密码、头像、资料卡，
     * 没用完的设密码链接作废。同一个事务里发 UserDeleted：移出所有团队、频道和小群。提交后退出他所有设备，
     * 同事那边的名字和头像跟着变。
     */
    void delete(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        if (actorId.equals(employeeId)) {
            throw cannotTargetSelf();
        }
        tx.executeWithoutResult(status -> {
            var admins = lockSuperadminsIncluding(companyId, actorId);
            var user = lockEmployee(companyId, employeeId);
            if (user.superadmin() && user.status() == AccountStatus.active && admins.size() <= 1) {
                throw lastSuperadmin();
            }
            users.markDeleted(user.id(), DELETED_NAME);
            if (user.avatarKey() != null) {
                avatars.discardFile(user.avatarKey());
            }
            tokens.revoke(user.id(), Purpose.set_password);
            tokens.revoke(user.id(), Purpose.reset_password);
            actions.record(companyId, actorId, user.id(), "delete");
            events.publishEvent(new UserDeleted(user.id(), actorId));
            revoker.revoke(user.id());
        });
        var gone = users.findById(employeeId).orElseThrow();
        events.publishEvent(new ProfileChanged(gone.id(), gone.displayName(), gone.locale(), gone.theme(), true,
            null, true, true));
    }

    /**
     * 指定或取消管理员。已经是（或已经不是）就什么都不做。
     * 取消自己：409 cannot_target_self；取消最后一个能用的：409 last_superadmin（正常走不到，自己总还在）。
     */
    void setSuperadmin(UUID actorId, UUID employeeId, boolean superadmin) {
        var companyId = access.requireSuperadmin(actorId);
        tx.executeWithoutResult(status -> {
            var admins = lockSuperadminsIncluding(companyId, actorId);
            var user = lockEmployee(companyId, employeeId);
            if (superadmin && user.id().equals(actorId)) {
                return; // 给自己指定：本来就是，什么都不做
            }
            if (user.id().equals(actorId)) {
                throw cannotTargetSelf();
            }
            if (superadmin) {
                if (!user.superadmin()) {
                    users.setCompanyRole(user.id(), "superadmin");
                    actions.record(companyId, actorId, user.id(), "grant_superadmin");
                }
                return;
            }
            if (user.superadmin()) {
                if (user.status() == AccountStatus.active && admins.size() <= 1) {
                    throw lastSuperadmin();
                }
                users.setCompanyRole(user.id(), null);
                actions.record(companyId, actorId, user.id(), "revoke_superadmin");
            }
        });
    }

    // ---- 工具 ----

    private UserRow lockEmployee(UUID companyId, UUID employeeId) {
        return users.lockEmployee(companyId, employeeId).orElseThrow(AdminService::employeeNotFound);
    }

    /**
     * 锁住本公司能用的管理员（先于员工那一行锁），确认操作的人还在里面：
     * 刚被别人同时取消或停用了的管理员，这次操作当作没有权限（404 not_found）。
     */
    private List<UUID> lockSuperadminsIncluding(UUID companyId, UUID actorId) {
        var admins = users.lockActiveSuperadmins(companyId);
        if (!admins.contains(actorId)) {
            throw AdminAccess.notFound();
        }
        return admins;
    }

    private static Application application(UserRow user) {
        return new Application(user.id(), user.displayName(), user.email(), user.locale(), user.createdAt());
    }

    static Employee employee(UserRow user) {
        return new Employee(user.id(), user.displayName(), user.email(), user.status().name(), user.superadmin(),
            user.passwordHash() != null, user.lastSignInAt(), user.createdAt(),
            AvatarService.url(user.id(), user.avatarKey()), user.department(), user.jobTitle(), user.phone());
    }

    /** 设密码链接（set_password）或重设密码链接（reset_password）的邮件，按账号的语言写。 */
    private MailMessage linkMail(Link link) {
        var user = link.user();
        return link.purpose() == Purpose.set_password
            ? authEmails.setPassword(user.email(), user.displayName(), user.locale(), link.token())
            : authEmails.resetPassword(user.email(), user.displayName(), user.locale(), link.token());
    }

    /** 事务里发好的链接：账号、哪一种链接、令牌的明文，只用来写邮件。toString 不带令牌，免得不小心打进日志。 */
    record Link(UserRow user, Purpose purpose, String token) {

        @Override
        public String toString() {
            return "Link[" + user.id() + ", " + purpose + "]";
        }
    }

    static ApiException applicationNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "application_not_found", "No such pending application");
    }

    static ApiException employeeNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "employee_not_found", "No such employee in this company");
    }

    static ApiException emailTaken() {
        return new ApiException(HttpStatus.CONFLICT, "email_taken", "Email is already used in this company");
    }

    static ApiException applicationPending() {
        return new ApiException(HttpStatus.CONFLICT, "application_pending", "This email has a pending application");
    }

    static ApiException cannotTargetSelf() {
        return new ApiException(HttpStatus.CONFLICT, "cannot_target_self", "You cannot do this to yourself");
    }

    private static ApiException lastSuperadmin() {
        return new ApiException(HttpStatus.CONFLICT, "last_superadmin", "The company needs at least one superadmin");
    }
}
