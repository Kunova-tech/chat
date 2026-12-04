package app.chat.identity.internal;

import java.io.IOException;
import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Properties;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 启动时准备平台管理员（应用启动完成时做一次，重复启动不出错）：
 * <ol>
 *   <li>开发和 e2e 用的 admin@dev（chat.dev-admin.enabled，默认开，prod 配置里关；prod 配置激活时开着也不建）：
 *       建（或修正）公司 dev（名字 Dev）和账号 admin@dev（真名 Dev Admin，邮箱 admin@dev.example.test，
 *       平台管理员 + dev 的超级管理员）。密码第一次随机生成，写进 chat.dev-admin.file（默认 backend/data/dev-admin.properties，
 *       已被 .gitignore），以后启动读这个文件并保证账号的密码就是它。e2e 和种子脚本读这个文件登录。
 *       密码不写日志、不出现在任何接口里。</li>
 *   <li>chat.platform-admin-email（环境变量 PLATFORM_ADMIN_EMAIL，默认空）：找 kunzz 里这个邮箱、能用的账号，
 *       设成平台管理员和 kunzz 的超级管理员。全新的数据库里没有这个账号、kunzz 也还没有管理员时，
 *       按 chat.platform-admin-name / chat.platform-admin-username（PLATFORM_ADMIN_NAME / PLATFORM_ADMIN_USERNAME）
 *       建这个账号并把临时密码发到这个邮箱（见 configurePlatformAdmin）。正式环境靠这个有第一个平台管理员。</li>
 * </ol>
 * 测试要直接调这些方法，所以类和这些方法是 public（别的模块不能用，ModularityTests 检查）。
 */
@Component
public class PlatformBootstrap {

    private static final Logger log = LoggerFactory.getLogger(PlatformBootstrap.class);

    static final String DEV_COMPANY_CODE = "dev";
    static final String DEV_COMPANY_NAME = "Dev";
    static final String DEV_USERNAME = "admin";
    static final String DEV_DISPLAY_NAME = "Dev Admin";
    static final String DEV_EMAIL = "admin@dev.example.test";
    /** 开发用的平台管理员密码长度（用临时密码那套不容易看错的字）。 */
    static final int DEV_PASSWORD_LENGTH = 20;

    /** 操作记录里的三种（见 AdminActions）：启动时建了账号、换了临时密码、登录信息发出去了。 */
    static final String BOOTSTRAP_CREATED = "bootstrap_platform_admin";
    static final String BOOTSTRAP_REISSUE = "bootstrap_reissue";
    static final String BOOTSTRAP_MAILED = "bootstrap_mail_sent";
    /** 判断最近一次发的登录信息发出去没有时看这几种；别的管理员点过重发（resend_password）就算有人管了。 */
    private static final List<String> BOOTSTRAP_TRAIL = List.of(BOOTSTRAP_CREATED, BOOTSTRAP_REISSUE,
        BOOTSTRAP_MAILED, "resend_password");

    private final CompanyRepository companies;
    private final UserRepository users;
    private final ConsentRepository consents;
    private final PasswordEncoder encoder;
    private final TransactionTemplate tx;
    private final Environment environment;
    private final UsernameSuggester suggester;
    private final TempPasswords tempPasswords;
    private final AccountEmails emails;
    private final AdminActions actions;
    private final AdminMail mail;
    private final boolean devAdminEnabled;
    private final Path devAdminFile;
    private final String platformAdminEmail;
    private final String platformAdminName;
    private final String platformAdminUsername;
    private final String policyVersion;

    PlatformBootstrap(CompanyRepository companies, UserRepository users, ConsentRepository consents,
                      PasswordEncoder encoder, TransactionTemplate tx, Environment environment,
                      UsernameSuggester suggester, TempPasswords tempPasswords, AccountEmails emails,
                      AdminActions actions, AdminMail mail,
                      @Value("${chat.dev-admin.enabled}") boolean devAdminEnabled,
                      @Value("${chat.dev-admin.file}") Path devAdminFile,
                      @Value("${chat.platform-admin-email:}") String platformAdminEmail,
                      @Value("${chat.platform-admin-name:}") String platformAdminName,
                      @Value("${chat.platform-admin-username:}") String platformAdminUsername,
                      @Value("${chat.privacy.policy-version}") String policyVersion) {
        this.companies = companies;
        this.users = users;
        this.consents = consents;
        this.encoder = encoder;
        this.tx = tx;
        this.environment = environment;
        this.suggester = suggester;
        this.tempPasswords = tempPasswords;
        this.emails = emails;
        this.actions = actions;
        this.mail = mail;
        this.devAdminEnabled = devAdminEnabled;
        this.devAdminFile = devAdminFile;
        this.platformAdminEmail = platformAdminEmail;
        this.platformAdminName = platformAdminName;
        this.platformAdminUsername = platformAdminUsername;
        this.policyVersion = policyVersion;
    }

    @EventListener(ApplicationReadyEvent.class)
    void onReady() {
        if (devAdminEnabled) {
            ensureDevAdmin(devAdminFile, environment.acceptsProfiles(Profiles.of("prod")));
        }
        configurePlatformAdmin(CompanyRepository.KUNZZ, platformAdminEmail, platformAdminName, platformAdminUsername);
    }

    /**
     * 准备开发用的 admin@dev，返回建好（或修正好）没有。prodProfile 为真时什么都不做、返回 false：
     * 正式环境就算误开了 chat.dev-admin.enabled，也不会多出一个密码放在服务器文件里的平台管理员。
     * 密码文件读写不了（比如目录没有权限）只记一条警告，不挡住启动。
     */
    public boolean ensureDevAdmin(Path file, boolean prodProfile) {
        if (prodProfile) {
            log.warn("Dev admin is never created under the prod profile; ignoring chat.dev-admin.enabled");
            return false;
        }
        String password;
        try {
            password = readOrCreatePassword(file);
        } catch (IOException e) {
            log.warn("Dev admin password file is not usable, skipping dev admin: {}", e.getClass().getName());
            return false;
        }
        tx.executeWithoutResult(status -> upsertDevAdmin(password));
        log.info("Dev platform admin ready: {}@{} (password in {})", DEV_USERNAME, DEV_COMPANY_CODE,
            file.toAbsolutePath());
        return true;
    }

    /** 只设已有账号（不建新账号）：等于 configurePlatformAdmin(kunzz, email, 空, 空)。 */
    public void promoteConfiguredAdmin(String email) {
        configurePlatformAdmin(CompanyRepository.KUNZZ, email, null, null);
    }

    /**
     * 准备 PLATFORM_ADMIN_EMAIL 指定的平台管理员（正式环境是 kunzz）。邮箱先去掉前后空格、转小写；为空什么都不做。
     * <ul>
     *   <li>公司里有这个邮箱、能用的账号：设成平台管理员和公司的超级管理员（已经设好了就不动）。</li>
     *   <li>没有这个邮箱的账号、公司里也还没有任何能用的超级管理员或平台管理员（全新的数据库）、而且设了真名
     *       （PLATFORM_ADMIN_NAME）：建这个账号——能用、超级管理员 + 平台管理员，用户名用 PLATFORM_ADMIN_USERNAME，
     *       不填就按真名建议；发临时密码（只存哈希、必须改密码、72 小时过期），登录信息发到这个邮箱。
     *       隐私说明留给他第一次登录时自己同意。</li>
     *   <li>启动时建的账号还没登录过：临时密码过期了、或者上次的邮件没发出去，就换一个新的再发一次
     *       （不然第一次启动时邮件服务器没配好就是死路：忘记密码对还没改临时密码的人回 409，也没有别人能点重发）。</li>
     * </ul>
     * 公司里已经有管理员、或者账号停用了，只记一条警告。日志里只写用户 id、登录名和邮件发出去没有，不写邮箱和密码。
     * 重复启动不出错，也不会多建账号。
     */
    public void configurePlatformAdmin(String companyCode, String email, String name, String username) {
        if (email == null || email.isBlank()) {
            return;
        }
        var company = companies.findByCode(companyCode);
        if (company.isEmpty()) {
            log.warn("PLATFORM_ADMIN_EMAIL is set but company {} does not exist", companyCode);
            return;
        }
        var address = AccountService.normalizeEmail(email);
        var existing = users.findInCompanyByEmail(company.get().id(), address);
        if (existing.isPresent()) {
            promote(company.get(), existing.get());
            return;
        }
        if (name == null || name.isBlank()) {
            log.warn("PLATFORM_ADMIN_EMAIL is set but no account in company {} has that email "
                + "(set PLATFORM_ADMIN_NAME to create it)", companyCode);
            return;
        }
        if (users.hasActiveAdmin(company.get().id())) {
            log.warn("PLATFORM_ADMIN_EMAIL matches no account and company {} already has an admin; not creating one",
                companyCode);
            return;
        }
        create(company.get(), address, name.trim(), username);
    }

    /** 已有的账号：能用就设成平台管理员 + 超级管理员，再看要不要补发登录信息。 */
    private void promote(CompanyRepository.CompanyRow company, UserRow row) {
        if (row.status() != AccountStatus.active) {
            log.warn("PLATFORM_ADMIN_EMAIL matches user {} in company {}, but that account is not active", row.id(),
                company.code());
            return;
        }
        if (!row.platformAdmin() || !row.superadmin()) {
            tx.executeWithoutResult(status -> {
                users.setPlatformAdmin(row.id(), true);
                users.setCompanyRole(row.id(), "superadmin");
            });
            log.info("Platform admin set from PLATFORM_ADMIN_EMAIL: user {}", row.id());
        }
        remailIfStuck(company, row);
    }

    /** 全新的数据库：建第一个平台管理员，发登录信息。 */
    private void create(CompanyRepository.CompanyRow company, String address, String name, String requested) {
        if (name.length() > 80 || !name.matches(Dtos.NO_CONTROL_CHARS)) {
            log.warn("PLATFORM_ADMIN_NAME is not a valid name (at most 80 characters, no control characters)");
            return;
        }
        var wanted = requested == null || requested.isBlank() ? null : requested.trim().toLowerCase(Locale.ROOT);
        if (wanted != null && !UsernameSuggester.valid(wanted)) {
            log.warn("PLATFORM_ADMIN_USERNAME must be 2-20 lowercase letters or digits");
            return;
        }
        record Created(UserRow user, TempPasswords.Issued issued) {
        }
        Created created;
        try {
            created = tx.execute(status -> {
                var username = wanted != null ? wanted : suggester.suggest(company.id(), name).orElse(null);
                if (username == null) {
                    log.warn("No username can be suggested from PLATFORM_ADMIN_NAME; set PLATFORM_ADMIN_USERNAME");
                    return null;
                }
                if (users.usernameTaken(company.id(), username)) {
                    log.warn("PLATFORM_ADMIN_USERNAME {} is already used in company {}", username, company.code());
                    return null;
                }
                var id = users.insertActive(company.id(), address, name, "zh-CN", username, null, false, null,
                    "superadmin");
                users.setPlatformAdmin(id, true);
                var issued = tempPasswords.issue(id);
                actions.record(company.id(), id, id, BOOTSTRAP_CREATED);
                return new Created(users.findById(id).orElseThrow(), issued);
            });
        } catch (DuplicateKeyException e) {
            // 另一个实例同时也在建
            log.warn("Platform admin from PLATFORM_ADMIN_EMAIL was created concurrently; skipping");
            return;
        }
        if (created == null) {
            return;
        }
        var user = created.user();
        boolean sent = sendCredentials(company, user, created.issued());
        log.info("Platform admin created from PLATFORM_ADMIN_EMAIL: user {} ({}@{}), mailSent={}", user.id(),
            user.username(), company.code(), sent);
    }

    /**
     * 启动时建的账号还没登录过、还在用临时密码：临时密码过期了，或者最近一次发的登录信息没发出去，
     * 就换一个新的临时密码再发。不是启动时建的账号（比如平台后台建的）不管，那些由管理员点重发。
     */
    private void remailIfStuck(CompanyRepository.CompanyRow company, UserRow row) {
        if (!row.mustChangePassword() || row.lastSignInAt() != null || row.username() == null) {
            return;
        }
        if (actions.lastAction(row.id(), List.of(BOOTSTRAP_CREATED)).isEmpty()) {
            return;
        }
        var last = actions.lastAction(row.id(), BOOTSTRAP_TRAIL).orElseThrow();
        boolean expired = row.tempPasswordExpiresAt() == null || !row.tempPasswordExpiresAt().isAfter(Instant.now());
        boolean mailed = !last.equals(BOOTSTRAP_CREATED) && !last.equals(BOOTSTRAP_REISSUE);
        if (mailed && !expired) {
            return;
        }
        var issued = tx.execute(status -> {
            var fresh = tempPasswords.issue(row.id());
            actions.record(company.id(), row.id(), row.id(), BOOTSTRAP_REISSUE);
            return fresh;
        });
        var user = users.findById(row.id()).orElseThrow();
        boolean sent = sendCredentials(company, user, issued);
        log.info("Platform admin from PLATFORM_ADMIN_EMAIL has not signed in yet; sent a new temporary password: "
            + "user {} ({}@{}), mailSent={}", user.id(), user.username(), company.code(), sent);
    }

    /** 事务提交以后发登录信息；发出去了记一笔，下次启动就知道不用再发。 */
    private boolean sendCredentials(CompanyRepository.CompanyRow company, UserRow user, TempPasswords.Issued issued) {
        boolean sent = mail.sendIfAllowed(() -> emails.credentials(user, company.code(), issued.password()));
        if (sent) {
            actions.record(company.id(), user.id(), user.id(), BOOTSTRAP_MAILED);
        }
        return sent;
    }

    /** 文件里有 password= 就用它；没有就随机生成一个写进去（目录不在就建）。 */
    private static String readOrCreatePassword(Path file) throws IOException {
        if (Files.exists(file)) {
            var props = new Properties();
            try (Reader reader = Files.newBufferedReader(file)) {
                props.load(reader);
            }
            var existing = props.getProperty("password");
            if (existing != null && !existing.isBlank()) {
                return existing.trim();
            }
        }
        var password = TempPasswords.generate(DEV_PASSWORD_LENGTH);
        var parent = file.toAbsolutePath().getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        Files.writeString(file, """
            # 开发和 e2e 用的平台管理员 admin@dev 的密码。每次启动后端都会把账号的密码设成这里的值。
            # 只在本机用，不要提交，不要发给别人。删掉这个文件，下次启动会换一个新密码。
            password=%s
            """.formatted(password));
        try {
            Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        } catch (UnsupportedOperationException e) {
            // Windows 没有 POSIX 权限，靠用户目录本身的权限
        }
        return password;
    }

    /** 在事务里建（或修正）公司 dev 和账号 admin@dev，保证密码就是 password。 */
    private void upsertDevAdmin(String password) {
        var company = companies.findByCode(DEV_COMPANY_CODE);
        UUID companyId;
        if (company.isEmpty()) {
            companyId = companies.insert(DEV_COMPANY_CODE, DEV_COMPANY_NAME);
        } else {
            companyId = company.get().id();
            if (!DEV_COMPANY_NAME.equals(company.get().name())) {
                companies.rename(companyId, DEV_COMPANY_NAME);
            }
            if (company.get().disabledAt() != null) {
                companies.setDisabled(companyId, false);
            }
        }
        var existing = users.findByUsername(companyId, DEV_USERNAME);
        UUID id;
        if (existing.isEmpty()) {
            id = users.insertActive(companyId, DEV_EMAIL, DEV_DISPLAY_NAME, "zh-CN", DEV_USERNAME,
                encoder.encode(password), false, null, "superadmin");
        } else {
            var row = existing.get();
            id = row.id();
            if (row.passwordHash() == null || row.mustChangePassword() || !encoder.matches(password, row.passwordHash())) {
                users.setOwnPassword(id, encoder.encode(password));
            }
            if (row.status() != AccountStatus.active) {
                users.setStatus(id, AccountStatus.active);
            }
            if (!row.superadmin()) {
                users.setCompanyRole(id, "superadmin");
            }
        }
        users.setPlatformAdmin(id, true);
        // 开发账号直接算同意了当前的隐私说明，e2e 和种子脚本登录后不用先点同意
        if (!consents.hasAccepted(id, policyVersion)) {
            consents.accept(id, policyVersion);
        }
    }
}
