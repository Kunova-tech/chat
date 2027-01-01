package app.chat.identity.internal;

import app.chat.identity.internal.AdminDtos.MailResult;
import app.chat.identity.internal.AdminService.Outgoing;
import app.chat.identity.internal.CompanyRepository.CompanyRow;
import app.chat.identity.internal.CompanyRepository.CompanyStats;
import app.chat.identity.internal.PlatformDtos.AddAdminRequest;
import app.chat.identity.internal.PlatformDtos.AiosDirectory;
import app.chat.identity.internal.PlatformDtos.AiosEntity;
import app.chat.identity.internal.PlatformDtos.AiosMerchant;
import app.chat.identity.internal.PlatformDtos.Company;
import app.chat.identity.internal.PlatformDtos.CompanyAdmin;
import app.chat.identity.internal.PlatformDtos.CompanyAios;
import app.chat.identity.internal.PlatformDtos.CreateCompanyRequest;
import app.chat.identity.internal.PlatformDtos.CreatedCompany;
import app.chat.identity.UserEvents.CompanyDeleting;
import app.chat.identity.internal.PlatformDtos.NewAdmin;
import app.chat.shared.web.ApiException;
import java.security.SecureRandom;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 「公司」页（ADR-0025）：超级管理员开公司（同时建第一个管理员）、停用和恢复公司、给公司加管理员、
 * 给还没换过密码的管理员重发临时密码。看不到任何公司的员工和聊天，只看得到公司名字、人数、管理员的名字和邮箱。
 * 公司要先停用，才能永久删除（连同里面所有的人、团队、聊天和文件，不能撤销）。每个改动都记进操作记录（admin_actions，company_id 记被操作的那家公司）。
 * 邮件等事务提交以后才发（AdminMail），事务回滚了就不会把一个没开通的账号的临时密码发出去。
 */
@Service
class PlatformService {

    /** 自动生成的公司 ID：'c' + 8 位小写字母和数字（界面上不显示，只是表里要有）。 */
    private static final String CODE_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Logger log = LoggerFactory.getLogger(PlatformService.class);

    private final AdminAccess access;
    private final DepartmentService departments;
    private final CompanyRepository companies;
    private final UserRepository users;
    private final TempPasswords tempPasswords;
    private final AccessRevoker revoker;
    private final AccountEmails emails;
    private final AdminActions actions;
    private final AdminMail mail;
    private final TransactionTemplate tx;
    private final AvatarService avatars;
    private final ApplicationEventPublisher events;
    private final AiosLinks aios;
    private final AiosLinkRepository links;
    private final DepartmentRepository departmentRows;

    PlatformService(AdminAccess access, DepartmentService departments, CompanyRepository companies, UserRepository users, TempPasswords tempPasswords,
                    AccessRevoker revoker, AccountEmails emails, AdminActions actions, AdminMail mail,
                    TransactionTemplate tx, AvatarService avatars, ApplicationEventPublisher events, AiosLinks aios,
                    AiosLinkRepository links, DepartmentRepository departmentRows) {
        this.access = access;
        this.departments = departments;
        this.companies = companies;
        this.users = users;
        this.tempPasswords = tempPasswords;
        this.revoker = revoker;
        this.emails = emails;
        this.actions = actions;
        this.mail = mail;
        this.tx = tx;
        this.avatars = avatars;
        this.events = events;
        this.aios = aios;
        this.links = links;
        this.departmentRows = departmentRows;
    }

    // ---- 公司 ----

    /** 所有公司，先建的在前。 */
    List<Company> companies(UUID actorId) {
        var actor = access.requirePlatformAdmin(actorId);
        var linked = links.all().stream().collect(Collectors.toMap(AiosLinkRepository.Link::companyId, Function.identity()));
        var following = departmentRows.followingCounts();
        return companies.findAllStats().stream().map(stats -> company(stats, actor, linked.get(stats.company().id()),
            following.getOrDefault(stats.company().id(), 0))).toList();
    }

    /**
     * AIOS 的所有商户，和它们的集团、公司开给了 chat 的哪家。只有这一个接口看得到所有商户的名字，只给超级管理员。
     * 拿不到时照样 200：problem 写原因，已经开好的公司还是看得到、管得了。
     */
    AiosDirectory aiosDirectory(UUID actorId) {
        access.requirePlatformAdmin(actorId);
        if (!aios.configured()) {
            return new AiosDirectory(false, null, List.of());
        }
        List<AiosClient.Merchant> merchants;
        try {
            merchants = aios.merchants();
        } catch (AiosProblem.AiosUnavailable e) {
            return new AiosDirectory(true, e.problem().name(), List.of());
        }
        var opened = links.all().stream().collect(Collectors.toMap(AiosLinkRepository.Link::entityId, AiosLinkRepository.Link::companyId));
        return new AiosDirectory(true, null, merchants.stream().map(m -> new AiosMerchant(m.id(), m.name(), m.status(),
            m.entities().stream().map(e -> new AiosEntity(e.id(), e.type(), e.name(), e.companies(), e.departments(),
                opened.get(e.id()))).toList())).toList());
    }

    /**
     * 给以前开的、还没连 AIOS 的公司连上：原来的部门、人、聊天都不动，AIOS 的部门加进来（同名的对上）。
     * 已经连着：409 aios_already_linked（要换先断开）；那个集团开给别家了：409 aios_entity_taken。
     */
    Company connectAios(UUID actorId, UUID companyId, String entityId) {
        var actor = access.requirePlatformAdmin(actorId);
        companies.findById(companyId).orElseThrow(PlatformService::companyNotFound);
        requireNotLinked(companyId);
        var entity = aios.openable(entityId);
        tx.executeWithoutResult(status -> {
            companies.lockForCreate();
            lockCompany(companyId);
            requireNotLinked(companyId);
            aios.attach(actorId, companyId, entity);
        });
        return one(companyId, actor);
    }

    /** 断开：部门和人都留着，以后在 chat 里管。 */
    void disconnectAios(UUID actorId, UUID companyId) {
        access.requirePlatformAdmin(actorId);
        companies.findById(companyId).orElseThrow(PlatformService::companyNotFound);
        aios.stop(actorId, companyId);
    }

    /** 商户停用了、集团找不到了，「先留着」：不再提醒，公司照常用。 */
    void keepCompany(UUID actorId, UUID companyId) {
        access.requirePlatformAdmin(actorId);
        companies.findById(companyId).orElseThrow(PlatformService::companyNotFound);
        links.sawProblem(companyId);
    }

    private void requireNotLinked(UUID companyId) {
        if (links.linked(companyId)) {
            throw new ApiException(HttpStatus.CONFLICT, "aios_already_linked", "This company already follows AIOS");
        }
    }

    /**
     * 开公司和它的第一个管理员（直接能用，发临时密码，第一次登录要换成自己的密码），在同一个事务里。
     * 公司名字已经有了（去掉前后空格、不分大小写）：409 company_name_taken；邮箱已经有账号（不管哪家公司）：409 email_taken。
     * 两种情况都不会留下半个公司。
     * 服务器填了 AIOS 时只能开给 AIOS 的一个集团或公司（没写 400 aios_entity_required，别的规则见 AiosLinks.openable、attach），
     * 它的部门同一个事务里带进来。
     */
    CreatedCompany createCompany(UUID actorId, CreateCompanyRequest request) {
        var actor = access.requirePlatformAdmin(actorId);
        var address = AccountService.normalizeEmail(request.adminEmail());
        if (aios.configured() && request.aiosEntityId() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "aios_entity_required", "Choose a group or company from AIOS");
        }
        var entity = request.aiosEntityId() == null ? null : aios.openable(request.aiosEntityId());
        /** 事务里建好的公司、管理员和要发的登录信息邮件。toString 不带邮件内容。 */
        record Created(UUID companyId, UserRow admin, Outgoing outgoing) {

            @Override
            public String toString() {
                return "Created[" + companyId + "]";
            }
        }
        Created created;
        try {
            created = tx.execute(status -> {
                companies.lockForCreate();
                if (companies.nameTaken(request.name())) {
                    throw companyNameTaken();
                }
                AdminService.requireEmailFree(users, address, null);
                var companyId = companies.insert(newCode(), request.name());
                actions.record(companyId, actorId, null, "create_company");
                if (entity != null) {
                    aios.attach(actorId, companyId, entity);
                }
                var admin = insertAdmin(actorId, companyId, request.adminName(), address, request.adminPhone(),
                    request.adminDepartment(), request.locale());
                return new Created(companyId, admin, credentials(admin, request.name()));
            });
        } catch (DuplicateKeyException e) {
            // 同时有人用了这个邮箱
            throw AdminService.emailTaken();
        }
        boolean sent = mail.sendIfAllowed(created.outgoing()::message);
        return new CreatedCompany(one(created.companyId(), actor), admin(created.admin()), sent);
    }

    /**
     * 停用公司：这家公司所有人不能登录（登录只说 invalid_credentials）、事务提交以后所有设备马上退出、
     * WebSocket 断开。已经停用的再停用一次也是 204（数据不变，只再收一遍会话）。
     * 不能停用自己所在的公司：409 cannot_disable_own_company。
     * 公司里有能用的超级管理员也不能停用：409 company_has_platform_admin（超级管理员之间不能互相关在外面）。
     */
    void disableCompany(UUID actorId, UUID companyId) {
        var actor = access.requirePlatformAdmin(actorId);
        if (actor.companyId().equals(companyId)) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_disable_own_company",
                "You cannot disable the company your own account belongs to");
        }
        tx.executeWithoutResult(status -> {
            var company = lockCompany(companyId);
            if (users.hasActivePlatformAdmin(companyId)) {
                throw new ApiException(HttpStatus.CONFLICT, "company_has_platform_admin",
                    "This company has a super admin; it cannot be disabled");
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

    /**
     * 永久删除公司：这家公司所有的账号、团队、频道、私聊、小群、消息、文件、头像、贴纸、日历、操作记录都删掉，不能撤销。
     * 要先停用：还能用的公司 409 company_not_disabled。自己所在的公司 409 cannot_delete_own_company；
     * 公司里有超级管理员（停用的也算）409 company_has_platform_admin。
     * 别的模块在同一个事务里收到 CompanyDeleting 删自己的数据；还有删不掉的（别家公司的数据引用了它，正常不会有）
     * 整个回滚，409 company_delete_blocked。磁盘上的文件事务提交后才删。
     */
    void deleteCompany(UUID actorId, UUID companyId) {
        var actor = access.requirePlatformAdmin(actorId);
        if (actor.companyId().equals(companyId)) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_delete_own_company",
                "You cannot delete the company your own account belongs to");
        }
        int removed;
        try {
            removed = tx.execute(status -> {
                var company = lockCompany(companyId);
                if (company.disabledAt() == null) {
                    throw new ApiException(HttpStatus.CONFLICT, "company_not_disabled", "Disable the company first");
                }
                if (users.hasPlatformAdmin(companyId)) {
                    throw new ApiException(HttpStatus.CONFLICT, "company_has_platform_admin",
                        "This company has a super admin; it cannot be deleted");
                }
                var userIds = users.allIdsOf(companyId);
                users.avatarKeysOf(companyId).forEach(avatars::discardFile);
                users.coverKeysOf(companyId).forEach(avatars::discardFile);
                users.wallpaperKeysOf(companyId).forEach(avatars::discardFile);
                // 账号还在的时候通知别的模块：团队、会话、文件、通话各自删掉自己的
                events.publishEvent(new CompanyDeleting(companyId, userIds));
                actions.deleteForCompany(companyId, userIds);
                var count = users.deleteAllOf(companyId);
                departments.deleteAllOf(companyId);
                companies.delete(companyId);
                actions.record(actor.companyId(), actorId, null, "delete_company");
                return count;
            });
        } catch (DataIntegrityViolationException e) {
            throw new ApiException(HttpStatus.CONFLICT, "company_delete_blocked",
                "Some data still refers to this company; nothing was deleted");
        }
        log.info("platform.company_deleted accounts={}", removed);
    }

    // ---- 公司的管理员 ----

    /** 公司的管理员（能用的和停用的），先建的在前。 */
    List<CompanyAdmin> admins(UUID actorId, UUID companyId) {
        access.requirePlatformAdmin(actorId);
        companies.findById(companyId).orElseThrow(PlatformService::companyNotFound);
        return users.findAdmins(companyId).stream().map(PlatformService::admin).toList();
    }

    /**
     * 给公司新建一个管理员（同开公司时的第一个）。邮箱已经有账号：409 email_taken；
     * 公司停用了：409 company_disabled（发出去的登录信息也登录不了）。
     */
    NewAdmin addAdmin(UUID actorId, UUID companyId, AddAdminRequest request) {
        access.requirePlatformAdmin(actorId);
        var address = AccountService.normalizeEmail(request.email());
        record Added(UserRow admin, Outgoing outgoing) {

            @Override
            public String toString() {
                return "Added[" + admin.id() + "]";
            }
        }
        Added added;
        try {
            added = tx.execute(status -> {
                var company = lockCompany(companyId);
                requireEnabled(company);
                AdminService.requireEmailFree(users, address, null);
                var admin = insertAdmin(actorId, companyId, request.displayName(), address, request.phone(),
                    request.department(), request.locale());
                return new Added(admin, credentials(admin, company.name()));
            });
        } catch (DuplicateKeyException e) {
            throw AdminService.emailTaken();
        }
        boolean sent = mail.sendIfAllowed(added.outgoing()::message);
        return new NewAdmin(admin(added.admin()), sent);
    }

    /**
     * 给还没换过自己密码的管理员重发临时密码（旧的作废，拿旧临时密码登录着的设备退出），事务提交以后发邮件。
     * 已经换过：409 password_already_set（之后忘了密码他自己点忘记密码，或者找本公司别的管理员）。
     * 公司停用了：409 company_disabled；他被停用了：409 employee_disabled；不是这家公司的管理员：404 admin_not_found。
     */
    MailResult sendTempPassword(UUID actorId, UUID companyId, UUID userId) {
        access.requirePlatformAdmin(actorId);
        var outgoing = tx.execute(status -> {
            var company = lockCompany(companyId);
            requireEnabled(company);
            var user = users.lockEmployee(companyId, userId).filter(UserRow::superadmin)
                .orElseThrow(PlatformService::adminNotFound);
            if (user.status() == AccountStatus.disabled) {
                throw new ApiException(HttpStatus.CONFLICT, "employee_disabled", "Enable this employee first");
            }
            if (user.passwordHash() != null && !user.mustChangePassword()) {
                throw AccountService.passwordAlreadySet();
            }
            var issued = tempPasswords.issue(user.id());
            revoker.revoke(user.id());
            actions.record(companyId, actorId, user.id(), "send_temp_password");
            return new Outgoing(emails.credentials(users.findById(user.id()).orElseThrow(), issued.password(),
                company.name()));
        });
        return new MailResult(mail.sendIfAllowed(outgoing::message));
    }

    /**
     * 取消一家公司的管理员：只是不再是管理员，变回这家公司的普通员工，账号、聊天都留着（超级管理员看不到员工，不在这里删人）。
     * 不是这家公司的管理员（别家的、普通员工、不存在的）：404 admin_not_found；公司停用了：409 company_disabled；
     * 自己：409 cannot_target_self；超级管理员受保护：409 cannot_target_platform_admin（先在管理后台取消超级管理员）；
     * 最后一个能用的管理员：409 last_superadmin（先加一个新的）。记在那家公司下面 revoke_superadmin，执行人是超级管理员。
     * 锁的顺序和管理后台一样：公司、那家公司能用的管理员、这个人。
     */
    void removeAdmin(UUID actorId, UUID companyId, UUID userId) {
        access.requirePlatformAdmin(actorId);
        tx.executeWithoutResult(status -> {
            var company = lockCompany(companyId);
            requireEnabled(company);
            var admins = users.lockActiveSuperadmins(companyId);
            var user = users.lockEmployee(companyId, userId).filter(UserRow::superadmin)
                .orElseThrow(PlatformService::adminNotFound);
            if (user.id().equals(actorId)) {
                throw AdminService.cannotTargetSelf();
            }
            AdminService.requireNotPlatformAdmin(user);
            if (user.status() == AccountStatus.active && admins.size() <= 1) {
                throw AdminService.lastSuperadmin();
            }
            users.setCompanyRole(user.id(), null);
            actions.record(companyId, actorId, user.id(), "revoke_superadmin");
        });
    }

    // ---- 超级管理员 ----

    /**
     * 把自己公司的一个员工设为（或取消）超级管理员：开公司、停用公司、给各家公司加管理员（看不到别家的员工和聊天）。
     * 只能是自己公司的人（别家的 id 和不存在的一样：404 employee_not_found）；停用了的不能设（409 employee_disabled），
     * 但可以取消。给自己设：本来就是，什么都不做；取消自己：409 cannot_target_self（免得没人能开公司）。
     * 已经是（或已经不是）就什么都不做。两个人同时互相取消：按 id 顺序锁两行，后到的发现自己已经不是了，当作没有权限（404）。
     */
    void setPlatformAdmin(UUID actorId, UUID userId, boolean platformAdmin) {
        var actor = access.requirePlatformAdmin(actorId);
        var companyId = actor.companyId();
        tx.executeWithoutResult(status -> {
            if (userId.equals(actorId)) {
                if (platformAdmin) {
                    return;
                }
                throw AdminService.cannotTargetSelf();
            }
            // 按 id 顺序锁，两个人同时操作对方时不会死锁
            boolean actorFirst = actorId.compareTo(userId) < 0;
            var first = users.lockEmployee(companyId, actorFirst ? actorId : userId);
            var second = users.lockEmployee(companyId, actorFirst ? userId : actorId);
            var me = actorFirst ? first : second;
            var user = (actorFirst ? second : first).orElseThrow(AdminService::employeeNotFound);
            if (me.filter(u -> u.status() == AccountStatus.active && u.platformAdmin()).isEmpty()) {
                throw AdminAccess.notFound();
            }
            if (platformAdmin) {
                if (user.status() != AccountStatus.active) {
                    throw new ApiException(HttpStatus.CONFLICT, "employee_disabled", "Enable this employee first");
                }
                if (!user.platformAdmin()) {
                    users.setPlatformAdmin(user.id(), true);
                    actions.record(companyId, actorId, user.id(), "grant_platform_admin");
                }
                return;
            }
            if (user.platformAdmin()) {
                users.setPlatformAdmin(user.id(), false);
                actions.record(companyId, actorId, user.id(), "revoke_platform_admin");
            }
        });
    }

    // ---- 工具 ----

    /** 在调用方的事务里建一个能用的公司管理员，发临时密码（只存哈希）。返回重新读的一行。 */
    private UserRow insertAdmin(UUID actorId, UUID companyId, String displayName, String address, String phone,
                                String department, String locale) {
        var lang = locale == null || locale.isBlank() ? "zh-CN" : locale;
        var id = users.insertActive(companyId, address, displayName, lang, null, "superadmin");
        var newPhone = Dtos.emptyToNull(phone);
        var newDepartment = departments.resolve(companyId, department);
        if (newPhone != null || newDepartment != null) {
            users.updateProfile(id, newDepartment == null ? List.of() : List.of(newDepartment), newPhone);
        }
        actions.record(companyId, actorId, id, "add_company_admin");
        return users.findById(id).orElseThrow();
    }

    /** 给刚建的管理员发临时密码，返回等提交以后再发的登录信息邮件（写明是哪家公司的管理员）。 */
    private Outgoing credentials(UserRow admin, String companyName) {
        var issued = tempPasswords.issue(admin.id());
        return new Outgoing(emails.credentials(users.findById(admin.id()).orElseThrow(), issued.password(),
            companyName));
    }

    /** 没有被占用的公司 ID（撞上了就再来一个）。要在 lockForCreate 之后调。 */
    private String newCode() {
        while (true) {
            var chars = new char[8];
            for (int i = 0; i < chars.length; i++) {
                chars[i] = CODE_ALPHABET.charAt(RANDOM.nextInt(CODE_ALPHABET.length()));
            }
            var code = "c" + new String(chars);
            if (companies.findByCode(code).isEmpty()) {
                return code;
            }
        }
    }

    private CompanyRow lockCompany(UUID companyId) {
        return companies.lockById(companyId).orElseThrow(PlatformService::companyNotFound);
    }

    private static void requireEnabled(CompanyRow company) {
        if (company.disabledAt() != null) {
            throw new ApiException(HttpStatus.CONFLICT, "company_disabled", "Enable the company first");
        }
    }

    private Company one(UUID companyId, UserRow actor) {
        return company(companies.findStats(companyId).orElseThrow(), actor, links.find(companyId).orElse(null),
            departmentRows.followingCounts().getOrDefault(companyId, 0));
    }

    private static Company company(CompanyStats stats, UserRow actor, AiosLinkRepository.Link link, int departmentCount) {
        var c = stats.company();
        return new Company(c.id(), c.name(), stats.employeeCount(), stats.adminCount(), c.createdAt(),
            c.disabledAt() != null, c.id().equals(actor.companyId()),
            link == null ? null : new CompanyAios(link.entityId(), link.entityType(), link.entityName(), link.merchantId(),
                link.merchantName(), departmentCount, link.lastOkAt(), link.problem() == null ? null : link.problem().name(),
                link.problemSeen()));
    }

    private static CompanyAdmin admin(UserRow user) {
        return new CompanyAdmin(user.id(), user.displayName(), user.email(), user.status().name(),
            user.passwordHash() != null && !user.mustChangePassword(), user.lastSignInAt(), user.createdAt(),
            user.platformAdmin());
    }

    static ApiException companyNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "company_not_found", "No such company");
    }

    static ApiException adminNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "admin_not_found", "No such admin in this company");
    }

    private static ApiException companyNameTaken() {
        return new ApiException(HttpStatus.CONFLICT, "company_name_taken", "A company with this name already exists");
    }
}
