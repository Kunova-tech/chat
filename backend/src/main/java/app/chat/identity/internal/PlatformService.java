package app.chat.identity.internal;

import app.chat.identity.internal.AdminDtos.Employee;
import app.chat.identity.internal.AdminDtos.MailResult;
import app.chat.identity.internal.AdminService.Credentials;
import app.chat.identity.internal.CompanyRepository.CompanyRow;
import app.chat.identity.internal.CompanyRepository.CompanyStats;
import app.chat.identity.internal.PlatformDtos.Company;
import app.chat.identity.internal.PlatformDtos.CreateCompanyRequest;
import app.chat.identity.internal.PlatformDtos.CreatedCompany;
import app.chat.identity.internal.PlatformDtos.EmployeeChoice;
import app.chat.identity.internal.PlatformDtos.NewSuperadmin;
import app.chat.identity.internal.PlatformDtos.NewSuperadminRequest;
import app.chat.shared.web.ApiException;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 平台后台：平台管理员建公司、给公司指定超级管理员（新建账号，或者把已有员工设成超级管理员）、
 * 给超级管理员改邮箱和重发临时密码、停用和恢复公司。看不到任何公司的聊天内容。
 * 每个改动都记进操作记录（admin_actions，记被操作的那家公司）。邮件等事务提交以后才发（AdminMail）。
 * 公司超级管理员不能动平台管理员（AdminService 里的 cannot_target_platform_admin），平台管理员的账号在这里管。
 */
@Service
class PlatformService {

    /** 选人列表最多给几个。 */
    static final int CHOICES_LIMIT = 50;

    private final AdminAccess access;
    private final CompanyRepository companies;
    private final UserRepository users;
    private final UsernameSuggester suggester;
    private final TempPasswords tempPasswords;
    private final AccessRevoker revoker;
    private final AccountEmails emails;
    private final AdminActions actions;
    private final AdminMail mail;
    private final TransactionTemplate tx;

    PlatformService(AdminAccess access, CompanyRepository companies, UserRepository users, UsernameSuggester suggester,
                    TempPasswords tempPasswords, AccessRevoker revoker, AccountEmails emails, AdminActions actions,
                    AdminMail mail, TransactionTemplate tx) {
        this.access = access;
        this.companies = companies;
        this.users = users;
        this.suggester = suggester;
        this.tempPasswords = tempPasswords;
        this.revoker = revoker;
        this.emails = emails;
        this.actions = actions;
        this.mail = mail;
        this.tx = tx;
    }

    // ---- 公司 ----

    /** 所有公司，先建的在前。 */
    List<Company> companies(UUID actorId) {
        access.requirePlatformAdmin(actorId);
        return companies.findAllStats().stream().map(PlatformService::company).toList();
    }

    /**
     * 建公司和它的第一个超级管理员（不用审核，直接生成用户名和临时密码，事务提交以后发登录信息邮件）。
     * 公司 ID 已经有了：409 company_code_taken；没填用户名、按真名又建议不出来：400 username_required（公司也不建）。
     */
    CreatedCompany createCompany(UUID actorId, CreateCompanyRequest request) {
        access.requirePlatformAdmin(actorId);
        if (companies.findByCode(request.code()).isPresent()) {
            throw companyCodeTaken();
        }
        record Created(UUID companyId, Credentials admin) {
        }
        Created created;
        try {
            created = tx.execute(status -> {
                var companyId = companies.insert(request.code(), request.name());
                actions.record(companyId, actorId, null, "create_company");
                var admin = insertSuperadmin(actorId, companyId, request.adminName(), request.adminEmail(),
                    request.adminUsername(), request.locale());
                return new Created(companyId, admin);
            });
        } catch (DuplicateKeyException e) {
            // 公司是新建的，账号不会和别人重；只可能是同时有人建了同一个公司 ID
            throw companyCodeTaken();
        }
        var company = companies.findStats(created.companyId()).orElseThrow();
        return new CreatedCompany(company(company), sendCredentials(company.company().code(), created.admin()));
    }

    /**
     * 停用公司：这家公司所有人不能登录（登录只说 invalid_credentials）、所有设备马上退出、WebSocket 断开、
     * 推送订阅删掉，申请链接 404。已经停用的再停用一次也是 204（数据不变，只再收一遍会话）。
     * 不能停用自己所在的公司：409 cannot_disable_own_company（不然服务器就没人能管了）。
     * 公司里有能用的平台管理员也不能停用：409 company_has_platform_admin（平台管理员之间不能互相关在外面，
     * 停了就只能改数据库才救得回来）。
     */
    void disableCompany(UUID actorId, UUID companyId) {
        access.requirePlatformAdmin(actorId);
        if (users.findById(actorId).map(UserRow::companyId).filter(companyId::equals).isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_disable_own_company",
                "You cannot disable the company your own account belongs to");
        }
        tx.executeWithoutResult(status -> {
            var company = lockCompany(companyId);
            if (users.hasActivePlatformAdmin(companyId)) {
                throw new ApiException(HttpStatus.CONFLICT, "company_has_platform_admin",
                    "This company has a platform admin; it cannot be disabled");
            }
            if (company.disabledAt() == null) {
                companies.setDisabled(companyId, true);
                actions.record(companyId, actorId, null, "disable_company");
            }
            // 事务提交以后挨个退出（AccessRevoker 在 afterCommit 里做）
            users.employeeIds(companyId).forEach(revoker::revoke);
        });
    }

    /** 恢复公司：只清掉停用时间，单独停用了的员工还是停用的。本来就能用的也是 204。 */
    void enableCompany(UUID actorId, UUID companyId) {
        access.requirePlatformAdmin(actorId);
        tx.executeWithoutResult(status -> {
            var company = lockCompany(companyId);
            if (company.disabledAt() != null) {
                companies.setDisabled(companyId, false);
                actions.record(companyId, actorId, null, "enable_company");
            }
        });
    }

    // ---- 超级管理员 ----

    /** 公司的超级管理员（能用的和停用的），先建的在前。 */
    List<Employee> superadmins(UUID actorId, UUID companyId) {
        access.requirePlatformAdmin(actorId);
        var company = companies.findById(companyId).orElseThrow(PlatformService::companyNotFound);
        return users.findSuperadmins(companyId).stream().map(user -> AdminService.employee(company.code(), user))
            .toList();
    }

    /** 选人：公司里能用的、还不是超级管理员的员工，真名或用户名里有 q 的（不分大小写），最多 50 个。 */
    List<EmployeeChoice> employees(UUID actorId, UUID companyId, String q) {
        access.requirePlatformAdmin(actorId);
        var company = companies.findById(companyId).orElseThrow(PlatformService::companyNotFound);
        return users.searchPlainEmployees(companyId, q == null ? "" : q.trim(), CHOICES_LIMIT).stream()
            .map(user -> new EmployeeChoice(user.id(), user.displayName(),
                user.username() == null ? null : user.username() + "@" + company.code()))
            .toList();
    }

    /**
     * 给公司新建一个超级管理员（同建公司时的第一个）。邮箱本公司已经有人用（被拒的不算）：409 email_taken；
     * 用户名被占：409 username_taken；公司停用了：409 company_disabled（发出去的登录信息也登录不了）。
     */
    NewSuperadmin addSuperadmin(UUID actorId, UUID companyId, NewSuperadminRequest request) {
        access.requirePlatformAdmin(actorId);
        Credentials created;
        try {
            created = tx.execute(status -> {
                requireEnabled(lockCompany(companyId));
                return insertSuperadmin(actorId, companyId, request.displayName(), request.email(), request.username(),
                    request.locale());
            });
        } catch (DuplicateKeyException e) {
            // 同时有人用了同一个邮箱或用户名
            throw String.valueOf(e.getMessage()).contains("users_company_email_key")
                ? AdminService.emailTaken()
                : AdminService.usernameTaken();
        }
        var code = companies.findById(companyId).orElseThrow().code();
        return sendCredentials(code, created);
    }

    /** 把公司里已有的员工（能用的或停用的）设成超级管理员，不发邮件（他已经有密码）。已经是的什么都不做。 */
    void promote(UUID actorId, UUID companyId, UUID userId) {
        access.requirePlatformAdmin(actorId);
        tx.executeWithoutResult(status -> {
            lockCompany(companyId);
            var user = users.lockEmployee(companyId, userId).orElseThrow(AdminService::employeeNotFound);
            if (!user.superadmin()) {
                users.setCompanyRole(user.id(), "superadmin");
                actions.record(companyId, actorId, user.id(), "grant_superadmin");
            }
        });
    }

    /**
     * 改超级管理员的邮箱（建的时候填错了、收不到邮件），改完再重发临时密码。不退出他的设备。
     * 只能改还没登录过、还在用临时密码的超级管理员：他已经登录过（邮箱是对的、账号在用）就 409 superadmin_active，
     * 不然「改邮箱 + 重发临时密码」就能把别人正在用的账号连同聊天记录交给新邮箱。平台管理员：409
     * cannot_target_platform_admin。邮箱本公司已经有别人用：409 email_taken。不是这家公司的超级管理员：404
     * superadmin_not_found。改成以后给旧邮箱发一封通知（不带密码，也不写新邮箱）。
     */
    Employee changeEmail(UUID actorId, UUID companyId, UUID userId, String email) {
        access.requirePlatformAdmin(actorId);
        var company = companies.findById(companyId).orElseThrow(PlatformService::companyNotFound);
        var address = AccountService.normalizeEmail(email);
        UserRow before;
        try {
            before = tx.execute(status -> {
                var user = lockSuperadmin(companyId, userId);
                if (user.platformAdmin()) {
                    throw new ApiException(HttpStatus.CONFLICT, "cannot_target_platform_admin",
                        "A platform admin's email cannot be changed here");
                }
                // 在锁住的这一行上判断，免得他刚好在这时候登录
                if (!user.mustChangePassword() || user.lastSignInAt() != null) {
                    throw new ApiException(HttpStatus.CONFLICT, "superadmin_active",
                        "This superadmin has already signed in; the email can no longer be changed here");
                }
                if (user.email().equals(address)) {
                    return null;
                }
                var other = users.findInCompanyByEmail(companyId, address);
                if (other.isPresent() && !other.get().id().equals(user.id())) {
                    throw AdminService.emailTaken();
                }
                users.setEmail(user.id(), address);
                actions.record(companyId, actorId, user.id(), "edit_email");
                return user;
            });
        } catch (DuplicateKeyException e) {
            throw AdminService.emailTaken();
        }
        if (before != null) {
            mail.sendIfAllowed(() -> emails.emailChanged(before, company.name()));
        }
        return AdminService.employee(company.code(), users.findById(userId).orElseThrow());
    }

    /**
     * 给超级管理员重发临时密码（AccessRevoker.reissueTempPassword：旧密码作废、他所有设备退出、WebSocket 断开），
     * 事务提交以后发登录信息邮件。不能给自己：409 cannot_target_self；公司停用了：409 company_disabled；
     * 他被停用了：409 employee_disabled；老账号还没有用户名：409 username_required。
     */
    MailResult resendPassword(UUID actorId, UUID companyId, UUID userId) {
        access.requirePlatformAdmin(actorId);
        if (actorId.equals(userId)) {
            throw AdminService.cannotTargetSelf();
        }
        var reissued = tx.execute(status -> {
            requireEnabled(lockCompany(companyId));
            var user = lockSuperadmin(companyId, userId);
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
        var code = companies.findById(companyId).orElseThrow().code();
        return new MailResult(mail.sendIfAllowed(() -> emails.credentials(reissued.user(), code,
            reissued.tempPassword())));
    }

    // ---- 工具 ----

    /**
     * 在调用方的事务里建一个能用的超级管理员：用户名不填就按真名建议，临时密码 72 小时过期（TempPasswords.issue）。
     * 返回重新读的一行和临时密码明文（只用来写邮件）。
     */
    private Credentials insertSuperadmin(UUID actorId, UUID companyId, String displayName, String email,
                                         String username, String locale) {
        var address = AccountService.normalizeEmail(email);
        if (users.findInCompanyByEmail(companyId, address).isPresent()) {
            throw AdminService.emailTaken();
        }
        var name = username != null ? username : suggester.suggest(companyId, displayName).orElseThrow(
            () -> new ApiException(HttpStatus.BAD_REQUEST, "username_required",
                "No username can be suggested from this name; enter one"));
        if (users.usernameTaken(companyId, name)) {
            throw AdminService.usernameTaken();
        }
        var id = users.insertActive(companyId, address, displayName, locale == null ? "zh-CN" : locale, name, null,
            false, null, "superadmin");
        var issued = tempPasswords.issue(id);
        actions.record(companyId, actorId, id, "grant_superadmin");
        return new Credentials(users.findById(id).orElseThrow(), issued.password());
    }

    /** 事务提交以后发登录信息邮件。 */
    private NewSuperadmin sendCredentials(String companyCode, Credentials created) {
        var user = created.user();
        boolean sent = mail.sendIfAllowed(() -> emails.credentials(user, companyCode, created.tempPassword()));
        return new NewSuperadmin(user.id(), user.username() + "@" + companyCode, sent);
    }

    private CompanyRow lockCompany(UUID companyId) {
        return companies.lockById(companyId).orElseThrow(PlatformService::companyNotFound);
    }

    private UserRow lockSuperadmin(UUID companyId, UUID userId) {
        return users.lockSuperadmin(companyId, userId).orElseThrow(PlatformService::superadminNotFound);
    }

    private static void requireEnabled(CompanyRow company) {
        if (company.disabledAt() != null) {
            throw new ApiException(HttpStatus.CONFLICT, "company_disabled", "Enable the company first");
        }
    }

    private static Company company(CompanyStats stats) {
        var c = stats.company();
        return new Company(c.id(), c.code(), c.name(), stats.employeeCount(), stats.pendingCount(),
            c.disabledAt() != null);
    }

    static ApiException companyNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "company_not_found", "No such company");
    }

    static ApiException superadminNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "superadmin_not_found", "No such superadmin in this company");
    }

    private static ApiException companyCodeTaken() {
        return new ApiException(HttpStatus.CONFLICT, "company_code_taken", "This company ID is already used");
    }
}
