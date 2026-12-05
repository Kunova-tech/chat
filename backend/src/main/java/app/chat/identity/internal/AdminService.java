package app.chat.identity.internal;

import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.identity.internal.AdminDtos.Application;
import app.chat.identity.internal.AdminDtos.Approved;
import app.chat.identity.internal.AdminDtos.Employee;
import app.chat.identity.internal.AdminDtos.MailResult;
import app.chat.identity.internal.AdminDtos.UsernameAssigned;
import app.chat.identity.internal.AdminDtos.UsernameCheck;
import app.chat.shared.web.ApiException;
import java.util.List;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 公司管理后台：超级管理员只看、只改自己公司的申请和员工。
 * - 申请：批准、拒绝、修改都先锁住申请那一行（UserRepository.lockPending），连点两次批准只有第一次成功、只发一封邮件。
 * - 员工：能用的和停用的账号（不含等审核、被拒的）。改之前先锁住这一行（UserRepository.lockEmployee）；
 *   别家公司的、等审核的、被拒的 id 一律 404 employee_not_found。停用、重发临时密码会马上退出这个人所有设备、断开 WebSocket。
 * 邮件等事务提交以后才发：事务回滚了就不会把一个没开通的账号的密码发出去。
 */
@Service
class AdminService {

    private static final List<AccountStatus> EMPLOYEE_STATUSES = List.of(AccountStatus.active, AccountStatus.disabled);

    private final AdminAccess access;
    private final UserRepository users;
    private final CompanyRepository companies;
    private final UsernameSuggester suggester;
    private final TempPasswords tempPasswords;
    private final AccessRevoker revoker;
    private final AccountEmails emails;
    private final AdminActions actions;
    private final AdminMail mail;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    AdminService(AdminAccess access, UserRepository users, CompanyRepository companies, UsernameSuggester suggester,
                 TempPasswords tempPasswords, AccessRevoker revoker, AccountEmails emails, AdminActions actions,
                 AdminMail mail, ApplicationEventPublisher events, TransactionTemplate tx) {
        this.access = access;
        this.users = users;
        this.companies = companies;
        this.suggester = suggester;
        this.tempPasswords = tempPasswords;
        this.revoker = revoker;
        this.emails = emails;
        this.actions = actions;
        this.mail = mail;
        this.events = events;
        this.tx = tx;
    }

    // ---- 申请 ----

    /** 本公司等审核的申请，先申请的在前。 */
    List<Application> applications(UUID actorId) {
        var companyId = access.requireSuperadmin(actorId);
        return users.findByCompany(companyId, List.of(AccountStatus.pending)).stream()
            .map(user -> application(companyId, user))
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
            return application(companyId, updated);
        } catch (DuplicateKeyException e) {
            // 同时有人用这个邮箱申请了
            throw emailTaken();
        }
    }

    /** 用户名格式对不对、本公司有没有人用（任何状态都算占用）。 */
    UsernameCheck checkUsername(UUID actorId, String username) {
        var companyId = access.requireSuperadmin(actorId);
        var name = AdminDtos.normalizeUsername(username);
        if (!UsernameSuggester.valid(name)) {
            return new UsernameCheck(false, false);
        }
        return new UsernameCheck(true, !users.usernameTaken(companyId, name));
    }

    /**
     * 批准：账号能用、给用户名、发临时密码（存哈希，72 小时过期），事务提交以后发登录信息邮件。
     * 用户名已经被占（包括刚好同时被别人占了）：409 username_taken。
     * 邮件发不出去（发送失败，或者这个收件人这一小时已经收够 5 封）也照样批准，mailSent 为假。
     */
    Approved approve(UUID actorId, UUID applicationId, String username) {
        var companyId = access.requireSuperadmin(actorId);
        var company = companies.findById(companyId).orElseThrow();
        Credentials activated;
        try {
            activated = tx.execute(status -> {
                var user = users.lockPending(companyId, applicationId).orElseThrow(AdminService::applicationNotFound);
                if (users.usernameTaken(companyId, username)) {
                    throw usernameTaken();
                }
                users.activate(user.id(), username);
                var issued = tempPasswords.issue(user.id());
                actions.record(companyId, actorId, user.id(), "approve");
                return new Credentials(users.findById(user.id()).orElseThrow(), issued.password());
            });
        } catch (DuplicateKeyException e) {
            throw usernameTaken();
        }
        var user = activated.user();
        boolean sent = mail.sendIfAllowed(() -> emails.credentials(user, company.code(), activated.tempPassword()));
        return new Approved(user.id(), user.username() + "@" + company.code(), sent);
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
        var code = companies.findById(companyId).orElseThrow().code();
        return users.findByCompany(companyId, EMPLOYEE_STATUSES).stream().map(user -> employee(code, user)).toList();
    }

    /**
     * 改真名（名字自己不能改，只有超级管理员能改）。名字真的变了才记操作、
     * 发布 ProfileChanged（事务提交以后）：同团队的人收到 user.updated，本人的设备收到 me.updated。
     */
    Employee rename(UUID actorId, UUID employeeId, String displayName) {
        var companyId = access.requireSuperadmin(actorId);
        var code = companies.findById(companyId).orElseThrow().code();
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
                AvatarService.url(after.id(), after.avatarKey()), false));
        }
        return employee(code, after);
    }

    /**
     * 重发临时密码：新生成一个、旧密码（包括他自己改过的）作废，回到必须改密码，72 小时后过期；
     * 他所有设备退出、WebSocket 断开（AccessRevoker.reissueTempPassword）。事务提交以后发登录信息邮件。
     * 不能对自己：409 cannot_target_self；对平台管理员：409 cannot_target_platform_admin；
     * 停用了的员工：409 employee_disabled（先恢复）；老账号还没有用户名：409 username_required（邮件里要写用户名，先补用户名）。
     */
    MailResult resendPassword(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        if (actorId.equals(employeeId)) {
            throw cannotTargetSelf();
        }
        var company = companies.findById(companyId).orElseThrow();
        var reissued = tx.execute(status -> {
            var user = lockEmployee(companyId, employeeId);
            requireNotPlatformAdmin(user);
            if (user.status() == AccountStatus.disabled) {
                throw new ApiException(HttpStatus.CONFLICT, "employee_disabled", "Enable this employee first");
            }
            if (user.username() == null) {
                throw new ApiException(HttpStatus.CONFLICT, "username_required", "Assign a username first");
            }
            var issued = revoker.reissueTempPassword(user.id());
            actions.record(companyId, actorId, user.id(), "resend_password");
            return new Credentials(users.findById(user.id()).orElseThrow(), issued.password());
        });
        return new MailResult(
            mail.sendIfAllowed(() -> emails.credentials(reissued.user(), company.code(), reissued.tempPassword())));
    }

    /**
     * 停用：不能登录，所有设备马上退出、WebSocket 断开、浏览器推送订阅删掉。不能停用自己：409 cannot_target_self；
     * 不能停用平台管理员：409 cannot_target_platform_admin。
     * 可以停用别的超级管理员；万一他是最后一个能用的超级管理员：409 last_superadmin（正常走不到，自己总还在）。
     */
    void disable(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        if (actorId.equals(employeeId)) {
            throw cannotTargetSelf();
        }
        tx.executeWithoutResult(status -> {
            var admins = lockSuperadminsIncluding(companyId, actorId);
            var user = lockEmployee(companyId, employeeId);
            requireNotPlatformAdmin(user);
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
     * 给还没有用户名的老账号补用户名，事务提交以后发邮件告诉他（密码不变）。从此只能用用户名登录，邮箱不行了。
     * 已经有用户名：409 username_already_set；用户名本公司有人用了：409 username_taken。
     */
    UsernameAssigned assignUsername(UUID actorId, UUID employeeId, String username) {
        var companyId = access.requireSuperadmin(actorId);
        var company = companies.findById(companyId).orElseThrow();
        UserRow user;
        try {
            user = tx.execute(status -> {
                var row = lockEmployee(companyId, employeeId);
                if (row.username() != null) {
                    throw new ApiException(HttpStatus.CONFLICT, "username_already_set", "This account has a username");
                }
                if (users.usernameTaken(companyId, username)) {
                    throw usernameTaken();
                }
                users.setUsername(row.id(), username);
                actions.record(companyId, actorId, row.id(), "assign_username");
                return users.findById(row.id()).orElseThrow();
            });
        } catch (DuplicateKeyException e) {
            throw usernameTaken();
        }
        boolean sent = mail.sendIfAllowed(() -> emails.usernameAssigned(user, company.code()));
        return new UsernameAssigned(user.username() + "@" + company.code(), sent);
    }

    /**
     * 指定或取消超级管理员。已经是（或已经不是）就什么都不做。
     * 取消自己：409 cannot_target_self；取消最后一个能用的：409 last_superadmin（正常走不到，自己总还在）。
     * 平台管理员的超级管理员身份只有平台后台能改：指定或取消都是 409 cannot_target_platform_admin。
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
            requireNotPlatformAdmin(user);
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

    /** 公司超级管理员不能停用、重发临时密码、改超级管理员身份的人：平台管理员（他只归平台后台管）。 */
    private static void requireNotPlatformAdmin(UserRow user) {
        if (user.platformAdmin()) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_target_platform_admin",
                "The platform admin can only be changed in the platform console");
        }
    }

    /**
     * 锁住本公司能用的超级管理员（先于员工那一行锁），确认操作的人还在里面：
     * 刚被别人同时取消或停用了的超级管理员，这次操作当作没有权限（404 not_found）。
     */
    private List<UUID> lockSuperadminsIncluding(UUID companyId, UUID actorId) {
        var admins = users.lockActiveSuperadmins(companyId);
        if (!admins.contains(actorId)) {
            throw AdminAccess.notFound();
        }
        return admins;
    }

    private Application application(UUID companyId, UserRow user) {
        return new Application(user.id(), user.displayName(), user.email(), user.locale(), user.createdAt(),
            suggester.suggest(companyId, user.displayName()).orElse(null));
    }

    static Employee employee(String companyCode, UserRow user) {
        return new Employee(user.id(), user.displayName(),
            user.username() == null ? null : user.username() + "@" + companyCode, user.email(), user.status().name(),
            user.superadmin(), user.mustChangePassword(), user.lastSignInAt(), user.createdAt(),
            AvatarService.url(user.id(), user.avatarKey()));
    }

    /** 事务里改好的账号（重新读的一行）和新临时密码的明文，只用来写邮件。toString 不带密码。 */
    record Credentials(UserRow user, String tempPassword) {

        @Override
        public String toString() {
            return "Credentials[" + user.id() + "]";
        }
    }

    static ApiException applicationNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "application_not_found", "No such pending application");
    }

    static ApiException employeeNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "employee_not_found", "No such employee in this company");
    }

    static ApiException usernameTaken() {
        return new ApiException(HttpStatus.CONFLICT, "username_taken", "Username is already used in this company");
    }

    static ApiException emailTaken() {
        return new ApiException(HttpStatus.CONFLICT, "email_taken", "Email is already used in this company");
    }

    static ApiException cannotTargetSelf() {
        return new ApiException(HttpStatus.CONFLICT, "cannot_target_self", "You cannot do this to yourself");
    }

    private static ApiException lastSuperadmin() {
        return new ApiException(HttpStatus.CONFLICT, "last_superadmin", "The company needs at least one superadmin");
    }
}
