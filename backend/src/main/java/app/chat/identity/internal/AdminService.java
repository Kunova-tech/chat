package app.chat.identity.internal;

import app.chat.identity.Department;
import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.identity.UserEvents.UserDeleted;
import app.chat.identity.internal.AdminDtos.Employee;
import app.chat.identity.internal.AdminDtos.EmployeeMail;
import app.chat.identity.internal.AdminDtos.MailResult;
import app.chat.identity.internal.UserTokenRepository.Purpose;
import app.chat.shared.mail.MailMessage;
import app.chat.shared.web.ApiException;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.UnaryOperator;
import java.util.stream.Stream;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 公司管理后台：管理员只看、只改自己公司的员工。新人不能自己申请，由管理员添加，邮件发临时密码（ADR-0024）。
 * - 员工：能用的和停用的账号（不含等审核、被拒的）。改之前先锁住这一行（UserRepository.lockEmployee）；
 *   别家公司的、等审核的、被拒的 id 一律 404 employee_not_found。停用会马上退出这个人所有设备、断开 WebSocket。
 * 邮件等事务提交以后才发：事务回滚了就不会把一个没开通的账号的临时密码发出去。
 * 超级管理员（platform_admin，ADR-0025）也是某家公司的员工，但公司管理员不能停用、删除他，
 * 不能取消他的管理员，不能改他的邮箱：409 cannot_target_platform_admin（不然公司管理员能把超级管理员关在外面）。
 */
@Service
class AdminService {

    private static final List<AccountStatus> EMPLOYEE_STATUSES = List.of(AccountStatus.active, AccountStatus.disabled);

    /** 删除了的员工在消息、成员列表里显示的名字。 */
    static final String DELETED_NAME = "Deleted user";

    private final AdminAccess access;
    private final DepartmentService departments;
    private final UserRepository users;
    private final UserTokenRepository tokens;
    private final AccessRevoker revoker;
    private final TempPasswords tempPasswords;
    private final AuthEmails authEmails;
    private final AccountEmails accountEmails;
    private final AdminActions actions;
    private final AdminMail mail;
    private final AvatarService avatars;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    AdminService(AdminAccess access, DepartmentService departments, UserRepository users, UserTokenRepository tokens, AccessRevoker revoker,
                 TempPasswords tempPasswords, AuthEmails authEmails, AccountEmails accountEmails, AdminActions actions, AdminMail mail,
                 AvatarService avatars, ApplicationEventPublisher events, TransactionTemplate tx) {
        this.access = access;
        this.departments = departments;
        this.users = users;
        this.tokens = tokens;
        this.revoker = revoker;
        this.tempPasswords = tempPasswords;
        this.authEmails = authEmails;
        this.accountEmails = accountEmails;
        this.actions = actions;
        this.mail = mail;
        this.avatars = avatars;
        this.events = events;
        this.tx = tx;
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
            events.publishEvent(new ProfileChanged(after.id(), after.displayName(), after.locale(), after.theme(), after.wallpaper(), WallpaperService.url(after.wallpaperKey()), true,
                AvatarService.url(after.id(), after.avatarKey()), false, false));
        }
        return employee(after);
    }

    /**
     * 改资料卡上的部门（第一个是主部门）、电话（两项一起交，空的是清空）。departmentIds 是 null 时按部门名 department 换主部门
     * （以前的页面），名字是空的就清掉所有部门。真的变了才记操作 edit_profile、
     * 发布 ProfileChanged（detailsChanged）：在线的同事收到 user.updated，本人的设备收到 me.updated。
     */
    Employee editProfile(UUID actorId, UUID employeeId, List<UUID> departmentIds, String department, String phone) {
        var companyId = access.requireSuperadmin(actorId);
        var newPhone = Dtos.emptyToNull(phone);
        var changed = tx.execute(status -> {
            var user = lockEmployee(companyId, employeeId);
            var now = departmentIds(user);
            List<UUID> next;
            if (departmentIds != null) {
                next = departmentIds.stream().distinct().toList();
                next.stream().filter(id -> !now.contains(id)).forEach(id -> departments.require(companyId, id));
            } else {
                var main = departments.resolve(companyId, department);
                next = main == null ? List.of()
                    : Stream.concat(Stream.of(main), now.stream().skip(1)).distinct().toList();
            }
            if (now.equals(next) && Objects.equals(user.phone(), newPhone)) {
                return false;
            }
            users.updateProfile(user.id(), next, newPhone);
            actions.record(companyId, actorId, user.id(), "edit_profile");
            return true;
        });
        var after = users.findById(employeeId).orElseThrow();
        if (Boolean.TRUE.equals(changed)) {
            events.publishEvent(new ProfileChanged(after.id(), after.displayName(), after.locale(), after.theme(), after.wallpaper(), WallpaperService.url(after.wallpaperKey()), false,
                AvatarService.url(after.id(), after.avatarKey()), false, true));
        }
        return employee(after);
    }

    /**
     * 「部门」页的加人、分配、移到别的部门：把这些员工都放进这个部门（已经在里面的不动）。from 是 null 时只是加进来，
     * 原来的部门都还在（原来没有部门的，这个就是主部门）；有 from 时是从那个部门移过来：离开 from，它是主部门的话这个接上。
     * 每个真的换了的人记 edit_profile、推 ProfileChanged，和改资料卡一样。
     * 别家公司的、删掉的员工 404 employee_not_found，整批不动。
     */
    DepartmentRepository.Row putInDepartment(UUID actorId, UUID departmentId, List<UUID> employeeIds, UUID from) {
        var companyId = access.requireSuperadmin(actorId);
        changeDepartments(actorId, companyId, employeeIds, () -> departments.require(companyId, departmentId),
            now -> Stream.concat(now.stream().map(id -> id.equals(from) ? departmentId : id), Stream.of(departmentId))
                .distinct().toList());
        return departments.row(companyId, departmentId);
    }

    /** 移出一个部门，别的部门还在；移出的是主部门时，剩下的第一个接上。本来就不在里面的不动。 */
    void removeFromDepartment(UUID actorId, UUID departmentId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        changeDepartments(actorId, companyId, List.of(employeeId), () -> departments.require(companyId, departmentId),
            now -> now.stream().filter(id -> !id.equals(departmentId)).toList());
    }

    private static List<UUID> departmentIds(UserRow user) {
        return user.departments().stream().map(Department::id).toList();
    }

    /** 一个事务里把这些员工的部门（第一个是主部门）换成 next 算出来的，提交以后给真的变了的人推新资料。 */
    private void changeDepartments(UUID actorId, UUID companyId, List<UUID> employeeIds, Runnable check,
                                   UnaryOperator<List<UUID>> next) {
        var changedIds = tx.execute(status -> {
            check.run();
            var changed = new ArrayList<UUID>();
            for (var id : employeeIds.stream().distinct().sorted().toList()) {
                var user = lockEmployee(companyId, id);
                var now = departmentIds(user);
                var then = next.apply(now);
                if (now.equals(then)) {
                    continue;
                }
                users.updateProfile(user.id(), then, user.phone());
                actions.record(companyId, actorId, user.id(), "edit_profile");
                changed.add(user.id());
            }
            return changed;
        });
        for (var id : changedIds) {
            users.findById(id).ifPresent(u -> events.publishEvent(new ProfileChanged(u.id(), u.displayName(), u.locale(),
                u.theme(), u.wallpaper(), WallpaperService.url(u.wallpaperKey()), false, AvatarService.url(u.id(), u.avatarKey()), false, true)));
        }
    }

    /**
     * 帮员工重新进来，事务提交以后发邮件：
     * - 还没换过自己的密码（还在用临时密码，或者老账号从没设过密码）：发新的临时密码（72 小时），
     *   旧的临时密码作废，拿旧临时密码登录着的设备都退出。记 send_temp_password。
     * - 已经换过：发重设密码链接（1 小时，和他自己点忘记密码一样），不清掉现在的密码、不踢他下线。
     *   想马上让某人进不来，用停用。记 send_password_link。
     * 停用了的员工：409 employee_disabled（先恢复）。对自己发临时密码没有意义（自己正登录着），
     * 但管理员一定换过密码，所以对自己总是发重设链接。
     */
    MailResult sendPasswordLink(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        var outgoing = tx.execute(status -> {
            var user = lockEmployee(companyId, employeeId);
            if (user.status() == AccountStatus.disabled) {
                throw new ApiException(HttpStatus.CONFLICT, "employee_disabled", "Enable this employee first");
            }
            if (!ownPassword(user)) {
                var mail = issueTempPassword(user);
                actions.record(companyId, actorId, user.id(), "send_temp_password");
                return mail;
            }
            var token = tokens.issue(user.id(), Purpose.reset_password, AccountService.RESET_TTL);
            actions.record(companyId, actorId, user.id(), "send_password_link");
            return new Outgoing(authEmails.resetPassword(user.email(), user.displayName(), user.locale(), token));
        });
        return new MailResult(mail.sendIfAllowed(outgoing::message));
    }

    /**
     * 添加员工：账号马上能用，带上电话、部门（可以不填）；发一个临时密码（72 小时），
     * 他用邮箱和临时密码登录，第一次登录先换成自己的密码，再同意隐私说明。邮箱先去空格、转小写。locale 为空当 zh-CN。
     * 邮箱已经有账号（不管哪家公司，含停用的）：409 email_taken。以前没处理完的申请（现在不能申请了）不挡：
     * 那一行当作被拒，再建新账号。邮件发不出去也照样添加，mailSent 为假（之后在员工列表里点「重发临时密码」）。
     */
    EmployeeMail addEmployee(UUID actorId, String displayName, String email, String locale, String phone,
                             String department) {
        var companyId = access.requireSuperadmin(actorId);
        var address = AccountService.normalizeEmail(email);
        var lang = locale == null || locale.isBlank() ? "zh-CN" : locale;
        var newPhone = Dtos.emptyToNull(phone);
        try {
            var added = tx.execute(status -> {
                requireEmailFree(users, address, null);
                var id = users.insertActive(companyId, address, displayName, lang, null, null);
                var newDepartment = departments.resolve(companyId, department);
                if (newPhone != null || newDepartment != null) {
                    users.updateProfile(id, newDepartment == null ? List.of() : List.of(newDepartment), newPhone);
                }
                var outgoing = issueTempPassword(users.findById(id).orElseThrow());
                actions.record(companyId, actorId, id, "add_employee");
                return new Added(users.findById(id).orElseThrow(), outgoing);
            });
            boolean sent = mail.sendIfAllowed(added.outgoing()::message);
            return new EmployeeMail(employee(added.user()), sent);
        } catch (DuplicateKeyException e) {
            // 同时有人用这个邮箱添加了
            throw emailTaken();
        }
    }

    /** 事务里建好的员工和要发的登录信息邮件。toString 不带邮件内容。 */
    private record Added(UserRow user, Outgoing outgoing) {
        @Override
        public String toString() {
            return "Added[" + user.id() + "]";
        }
    }

    /**
     * 改员工的登录邮箱（管理员自己的也可以）。改成现在的邮箱（大小写不同也算）什么都不做，mailSent 为假。
     * - 还没换过自己的密码：新邮箱收到新的临时密码（旧的作废，拿旧临时密码登录着的设备退出）。
     *   停用的不发（恢复以后管理员再点「重发临时密码」）。
     * - 换过：密码和已登录的设备都不动，没用过的重设密码链接作废；事务提交以后给旧邮箱发通知。
     * 新邮箱的冲突和添加一样：409 email_taken。
     */
    EmployeeMail changeEmail(UUID actorId, UUID employeeId, String email) {
        var companyId = access.requireSuperadmin(actorId);
        var address = AccountService.normalizeEmail(email);
        try {
            var result = tx.execute(status -> {
                var user = lockEmployee(companyId, employeeId);
                if (!user.id().equals(actorId)) {
                    requireNotPlatformAdmin(user);
                }
                if (user.email().equals(address)) {
                    return new Changed(user, false, null);
                }
                requireEmailFree(users, address, user.id());
                users.setEmail(user.id(), address);
                Outgoing outgoing = null;
                if (!ownPassword(user)) {
                    // 停用的账号登录不了，不发新的临时密码，旧链接作废；恢复以后管理员再发
                    if (user.status() == AccountStatus.active) {
                        outgoing = issueTempPassword(users.findById(user.id()).orElseThrow());
                    } else {
                        tokens.revoke(user.id(), Purpose.set_password);
                    }
                } else {
                    tokens.revoke(user.id(), Purpose.reset_password);
                }
                actions.record(companyId, actorId, user.id(), "change_email");
                return new Changed(user, true, outgoing);
            });
            var after = users.findById(employeeId).orElseThrow();
            if (!result.changed()) {
                return new EmployeeMail(employee(after), false);
            }
            boolean sent = result.outgoing() != null
                ? mail.sendIfAllowed(result.outgoing()::message)
                : mail.sendIfAllowed(() -> accountEmails.emailChanged(result.before(), after.email()));
            return new EmployeeMail(employee(after), sent);
        } catch (DuplicateKeyException e) {
            throw emailTaken();
        }
    }

    /** 事务里改邮箱的结果：改之前的账号、有没有真的改、要发给新邮箱的临时密码邮件（换过密码的没有）。 */
    private record Changed(UserRow before, boolean changed, Outgoing outgoing) {
        /** before 是整行账号（含密码哈希），万一被打进日志也不输出内容。 */
        @Override
        public String toString() {
            return "Changed[changed=" + changed + "]";
        }
    }

    /**
     * 邮箱没有人用（不管哪家公司，被拒的不算，邮箱全局唯一），不然 409 email_taken。exceptId 是自己。
     * 以前留下的等审核申请（现在不能申请了，也没有地方批准）不挡：那一行改成被拒，邮箱就空出来了。
     * 「公司」页开公司、加管理员也用这个。
     */
    static void requireEmailFree(UserRepository users, String address, UUID exceptId) {
        var other = users.findByEmail(address);
        if (other.isPresent() && !other.get().id().equals(exceptId)) {
            if (other.get().status() != AccountStatus.pending) {
                throw emailTaken();
            }
            users.setStatus(other.get().id(), AccountStatus.rejected);
        }
    }

    /** 换过自己的密码（有密码、而且不是临时密码）。 */
    private static boolean ownPassword(UserRow user) {
        return user.passwordHash() != null && !user.mustChangePassword();
    }

    /**
     * 发新的临时密码（TempPasswords.issue），拿旧临时密码登录着的设备在事务提交后退出。
     * 要在事务里调；返回的登录信息邮件等提交以后再发。
     */
    private Outgoing issueTempPassword(UserRow user) {
        var issued = tempPasswords.issue(user.id());
        revoker.revoke(user.id());
        return new Outgoing(accountEmails.credentials(user, issued.password()));
    }

    /**
     * 停用：不能登录，所有设备马上退出、WebSocket 断开、浏览器推送订阅删掉。不能停用自己：409 cannot_target_self。
     * 可以停用别的管理员，但不能停用超级管理员（409 cannot_target_platform_admin）；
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

    /**
     * 退出他所有设备（管理后台「快捷操作」的「全部退出」）：会话作废、WebSocket 断开、浏览器推送订阅删掉；账号照常能用，密码不变，
     * 重新登录就行。不能对自己用（409 cannot_target_self），不能对超级管理员用（409 cannot_target_platform_admin）。
     */
    void signOutEverywhere(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        if (actorId.equals(employeeId)) {
            throw cannotTargetSelf();
        }
        tx.executeWithoutResult(status -> {
            var user = lockEmployee(companyId, employeeId);
            requireNotPlatformAdmin(user);
            actions.record(companyId, actorId, user.id(), "sign_out_everywhere");
            revoker.revoke(user.id());
        });
    }

    /** 员工详情「最近动态」：管理员对他做过的事，新的在前，最多 50 条。不是本公司能用或停用的员工：404 employee_not_found。 */
    List<AdminActions.Entry> activity(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        users.findById(employeeId)
            .filter(u -> companyId.equals(u.companyId()) && EMPLOYEE_STATUSES.contains(u.status()))
            .orElseThrow(AdminService::employeeNotFound);
        return actions.forTarget(companyId, employeeId, 50);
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
            requireNotPlatformAdmin(user);
            if (user.superadmin() && user.status() == AccountStatus.active && admins.size() <= 1) {
                throw lastSuperadmin();
            }
            var cover = users.coverKeyOf(user.id());
            users.markDeleted(user.id(), DELETED_NAME);
            if (cover != null) {
                avatars.discardFile(cover);
            }
            if (user.wallpaperKey() != null) {
                avatars.discardFile(user.wallpaperKey());
            }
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
        events.publishEvent(new ProfileChanged(gone.id(), gone.displayName(), gone.locale(), gone.theme(), gone.wallpaper(), WallpaperService.url(gone.wallpaperKey()), true,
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
                requireNotPlatformAdmin(user);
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

    static Employee employee(UserRow user) {
        return new Employee(user.id(), user.displayName(), user.email(), user.status().name(), user.superadmin(),
            ownPassword(user), user.lastSignInAt(), user.createdAt(),
            AvatarService.url(user.id(), user.avatarKey()), user.department(), user.departments(), user.phone(),
            user.platformAdmin());
    }

    /** 超级管理员不能被公司管理员停用、删除、取消管理员、改邮箱：409 cannot_target_platform_admin。 */
    static void requireNotPlatformAdmin(UserRow user) {
        if (user.platformAdmin()) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_target_platform_admin",
                "A super admin cannot be changed here");
        }
    }

    /**
     * 事务里写好、等提交以后再发的邮件（里面有临时密码或重设链接）。toString 不带内容，免得不小心打进日志。
     */
    record Outgoing(MailMessage message) {

        @Override
        public String toString() {
            return "Outgoing[]";
        }
    }

    static ApiException employeeNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "employee_not_found", "No such employee in this company");
    }

    static ApiException emailTaken() {
        return new ApiException(HttpStatus.CONFLICT, "email_taken", "This email already has an account");
    }

    static ApiException cannotTargetSelf() {
        return new ApiException(HttpStatus.CONFLICT, "cannot_target_self", "You cannot do this to yourself");
    }

    static ApiException lastSuperadmin() {
        return new ApiException(HttpStatus.CONFLICT, "last_superadmin", "The company needs at least one superadmin");
    }
}
