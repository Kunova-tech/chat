package app.chat.identity.internal;

import app.chat.identity.internal.UserTokenRepository.Purpose;
import java.io.IOException;
import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.SecureRandom;
import java.util.List;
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
 * 启动时准备管理员（应用启动完成时做一次，重复启动不出错）。两种管理员（ADR-0025）：
 * 公司管理员（company_role = superadmin，只管自己公司）和超级管理员（platform_admin，开公司、管各家公司的管理员）。
 * <ol>
 *   <li>开发和 e2e 用的 admin@chat.test（chat.dev-admin.enabled，默认开，prod 配置里关；prod 配置激活时开着也不建）：
 *       在 kunzz 里按邮箱 admin@chat.test 建（或修正）这个账号（真名 Dev Admin，能用，kunzz 的管理员，也是超级管理员，
 *       同意了当前的隐私说明），用这个邮箱登录。密码第一次随机生成，写进 chat.dev-admin.file（默认 backend/data/dev-admin.properties，
 *       已被 .gitignore），以后启动读这个文件并保证账号的密码就是它。e2e 和种子脚本读这个文件登录。
 *       密码不写日志、不出现在任何接口里。</li>
 *   <li>第一个管理员和超级管理员：chat.platform-admin-email / chat.platform-admin-name（环境变量 PLATFORM_ADMIN_EMAIL、
 *       PLATFORM_ADMIN_NAME）。kunzz 里没有能用的管理员、或者哪里都没有能用的超级管理员时才动手，
 *       见 configureFirstAdmin。超级管理员只能这样指定。</li>
 * </ol>
 * 测试要直接调这些方法，所以类和这些方法是 public（别的模块不能用，ModularityTests 检查）。
 */
@Component
public class AdminBootstrap {

    private static final Logger log = LoggerFactory.getLogger(AdminBootstrap.class);

    public static final String DEV_DISPLAY_NAME = "Dev Admin";
    /** 开发管理员登录用的邮箱（在 kunzz 里）。 */
    public static final String DEV_EMAIL = "admin@chat.test";
    /** 开发管理员的密码长度。 */
    static final int DEV_PASSWORD_LENGTH = 20;
    /** 开发用的密码只用不容易看错的字（去掉 0 O 1 l I i o L）。 */
    private static final String DEV_PASSWORD_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"; // gitleaks:allow（字母表，不是密钥）
    private static final SecureRandom RANDOM = new SecureRandom();

    /**
     * 操作记录里的三种（见 AdminActions）：启动时建了账号、换了设密码链接、链接发出去了。
     * 「建了账号」的值还是以前的 bootstrap_platform_admin：老记录里是这个，补发要靠它认出启动时建的人。
     */
    static final String BOOTSTRAP_CREATED = "bootstrap_platform_admin";
    static final String BOOTSTRAP_REISSUE = "bootstrap_reissue";
    static final String BOOTSTRAP_MAILED = "bootstrap_mail_sent";
    /**
     * 判断最近一次发的链接发出去没有时看这几种；别的管理员点过「发设置密码链接」（send_password_link，
     * 老记录里是 resend_password）就算有人管了。
     */
    private static final List<String> BOOTSTRAP_TRAIL = List.of(BOOTSTRAP_CREATED, BOOTSTRAP_REISSUE,
        BOOTSTRAP_MAILED, "send_password_link", "resend_password");

    private final CompanyRepository companies;
    private final UserRepository users;
    private final ConsentRepository consents;
    private final PasswordEncoder encoder;
    private final TransactionTemplate tx;
    private final Environment environment;
    private final UserTokenRepository tokens;
    private final AuthEmails emails;
    private final AdminActions actions;
    private final AdminMail mail;
    private final boolean devAdminEnabled;
    private final Path devAdminFile;
    private final String firstAdminEmail;
    private final String firstAdminName;
    private final String policyVersion;

    AdminBootstrap(CompanyRepository companies, UserRepository users, ConsentRepository consents,
                   PasswordEncoder encoder, TransactionTemplate tx, Environment environment,
                   UserTokenRepository tokens, AuthEmails emails, AdminActions actions, AdminMail mail,
                   @Value("${chat.dev-admin.enabled}") boolean devAdminEnabled,
                   @Value("${chat.dev-admin.file}") Path devAdminFile,
                   @Value("${chat.platform-admin-email:}") String firstAdminEmail,
                   @Value("${chat.platform-admin-name:}") String firstAdminName,
                   @Value("${chat.privacy.policy-version}") String policyVersion) {
        this.companies = companies;
        this.users = users;
        this.consents = consents;
        this.encoder = encoder;
        this.tx = tx;
        this.environment = environment;
        this.tokens = tokens;
        this.emails = emails;
        this.actions = actions;
        this.mail = mail;
        this.devAdminEnabled = devAdminEnabled;
        this.devAdminFile = devAdminFile;
        this.firstAdminEmail = firstAdminEmail;
        this.firstAdminName = firstAdminName;
        this.policyVersion = policyVersion;
    }

    @EventListener(ApplicationReadyEvent.class)
    void onReady() {
        if (devAdminEnabled) {
            ensureDevAdmin(devAdminFile, environment.acceptsProfiles(Profiles.of("prod")));
        }
        configureFirstAdmin(firstAdminEmail, firstAdminName);
    }

    /**
     * 准备开发用的 admin@chat.test，返回建好（或修正好）没有。prodProfile 为真时什么都不做、返回 false：
     * 正式环境就算误开了 chat.dev-admin.enabled，也不会多出一个密码放在服务器文件里的管理员。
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
        var id = tx.execute(status -> upsertDevAdmin(password));
        log.info("Dev admin ready: user {} (password in {})", id, file.toAbsolutePath());
        return true;
    }

    /**
     * 准备第一个管理员和超级管理员（PLATFORM_ADMIN_EMAIL、PLATFORM_ADMIN_NAME）。邮箱先去掉前后空格、转小写；为空什么都不做。
     * 两件事分开看：kunzz 里有没有能用的管理员（active 的 superadmin），哪里有没有能用的超级管理员（platform_admin）。
     * <ul>
     *   <li>两种都有：不建、也不把这个邮箱的账号设成管理员（不然会推翻别的管理员取消他管理员身份的决定）。
     *       只有一件事：这个邮箱是启动时建的、还没设密码的人，设密码链接过期了或者上次的邮件没发出去，
     *       就换一个新链接再发（不然第一次启动时邮件服务器没配好，他就一直进不来）。</li>
     *   <li>没有能用的超级管理员（全新的库、V46 刚清掉以前的平台管理员，或者唯一的超级管理员被停用了）：
     *       这个邮箱已有能用的账号（不管哪家公司）就设成超级管理员。</li>
     *   <li>kunzz 里没有能用的管理员（全新的库，或者所有管理员都被停用、取消了，全被锁在外面）：
     *       这个邮箱已有的 kunzz 的能用账号就设成 kunzz 的管理员。</li>
     *   <li>上面两种缺一种、这个邮箱又没有账号、而且给了真名：在 kunzz 里建一个——能用、kunzz 的管理员、
     *       缺超级管理员时也是超级管理员、没有密码，发设密码链接（只存哈希、72 小时有效、只能用一次）到这个邮箱。
     *       隐私说明留给他第一次登录时自己同意。</li>
     * </ul>
     * 日志里只写用户 id 和邮件发出去没有，不写邮箱和令牌。重复启动不出错，也不会多建账号。
     */
    public void configureFirstAdmin(String email, String name) {
        if (email == null || email.isBlank()) {
            return;
        }
        var company = companies.home();
        var address = AccountService.normalizeEmail(email);
        var existing = users.findByEmail(address);
        boolean needPlatformAdmin = !users.hasActivePlatformAdmin();
        boolean needAdmin = !users.hasActiveAdmin(company.id());
        if (existing.isPresent()) {
            promote(company, existing.get(), needAdmin, needPlatformAdmin);
            return;
        }
        if (!needAdmin && !needPlatformAdmin) {
            return;
        }
        if (name == null || name.isBlank()) {
            log.warn("No active admin and PLATFORM_ADMIN_EMAIL matches no account; set PLATFORM_ADMIN_NAME to create it");
            return;
        }
        create(company, address, name.trim(), needPlatformAdmin);
    }

    /**
     * 这个邮箱已有的账号：缺超级管理员就设成超级管理员，kunzz 缺管理员（而且他在 kunzz）就设成 kunzz 的管理员，
     * 再看要不要补发设密码链接。账号不能用（停用、等审核）什么都不改。
     */
    private void promote(CompanyRepository.CompanyRow company, UserRow row, boolean needAdmin,
                         boolean needPlatformAdmin) {
        if (row.status() != AccountStatus.active) {
            if (needAdmin || needPlatformAdmin) {
                log.warn("No active admin; PLATFORM_ADMIN_EMAIL matches user {}, but that account is not active",
                    row.id());
            }
            return;
        }
        if (needPlatformAdmin && !row.platformAdmin()) {
            users.setPlatformAdmin(row.id(), true);
            log.info("No active super admin; made user {} a super admin from PLATFORM_ADMIN_EMAIL", row.id());
        }
        if (needAdmin && row.companyId().equals(company.id()) && !row.superadmin()) {
            users.setCompanyRole(row.id(), "superadmin");
            log.info("No active admin; made user {} an admin from PLATFORM_ADMIN_EMAIL", row.id());
        } else if (needAdmin && !row.companyId().equals(company.id())) {
            // 这个邮箱属于别家公司：不能拿来当 kunzz 的管理员。说一声，不然运维不知道为什么没恢复
            log.warn("No active admin in the home company; PLATFORM_ADMIN_EMAIL matches user {} in another company, "
                + "so no home admin was made. Set PLATFORM_ADMIN_EMAIL to an address in the home company or a new one", row.id());
        }
        remailIfStuck(row);
    }

    /** 缺管理员、也没有这个邮箱的账号：在 kunzz 里建第一个管理员（缺超级管理员时也是超级管理员），发设密码链接。 */
    private void create(CompanyRepository.CompanyRow company, String address, String name, boolean platformAdmin) {
        if (name.length() > 80 || !name.matches(Dtos.NO_CONTROL_CHARS)) {
            log.warn("PLATFORM_ADMIN_NAME is not a valid name (at most 80 characters, no control characters)");
            return;
        }
        /** 建好的账号和设密码链接的明文，只用来写邮件。toString 不带令牌。 */
        record Created(UserRow user, String token) {

            @Override
            public String toString() {
                return "Created[" + user.id() + "]";
            }
        }
        Created created;
        try {
            created = tx.execute(status -> {
                var id = users.insertActive(company.id(), address, name, "zh-CN", null, "superadmin");
                if (platformAdmin) {
                    users.setPlatformAdmin(id, true);
                }
                var token = tokens.issue(id, Purpose.set_password, AccountService.SETUP_TTL);
                actions.record(company.id(), id, id, BOOTSTRAP_CREATED);
                return new Created(users.findById(id).orElseThrow(), token);
            });
        } catch (DuplicateKeyException e) {
            // 另一个实例同时也在建
            log.warn("First admin from PLATFORM_ADMIN_EMAIL was created concurrently; skipping");
            return;
        }
        var user = created.user();
        boolean sent = sendLink(user, created.token());
        log.info("First admin created from PLATFORM_ADMIN_EMAIL: user {}, superAdmin={}, mailSent={}", user.id(),
            platformAdmin, sent);
    }

    /**
     * 启动时建的账号还没设密码、还没登录过：设密码链接过期了（没有还能用的），或者最近一次发的链接没发出去，
     * 就换一个新的链接再发（旧的作废）。不是启动时建的账号不管，那些由管理员点「发设置密码链接」，或者自己点忘记密码。
     */
    private void remailIfStuck(UserRow row) {
        if (row.passwordHash() != null || row.lastSignInAt() != null) {
            return;
        }
        if (actions.lastAction(row.id(), List.of(BOOTSTRAP_CREATED)).isEmpty()) {
            return;
        }
        var last = actions.lastAction(row.id(), BOOTSTRAP_TRAIL).orElseThrow();
        boolean expired = !tokens.hasLive(row.id(), Purpose.set_password);
        boolean mailed = !last.equals(BOOTSTRAP_CREATED) && !last.equals(BOOTSTRAP_REISSUE);
        if (mailed && !expired) {
            return;
        }
        var token = tx.execute(status -> {
            var fresh = tokens.issue(row.id(), Purpose.set_password, AccountService.SETUP_TTL);
            actions.record(row.companyId(), row.id(), row.id(), BOOTSTRAP_REISSUE);
            return fresh;
        });
        var user = users.findById(row.id()).orElseThrow();
        boolean sent = sendLink(user, token);
        log.info("First admin from PLATFORM_ADMIN_EMAIL has not set a password yet; sent a new set-password link: "
            + "user {}, mailSent={}", user.id(), sent);
    }

    /** 事务提交以后发设密码链接；发出去了记一笔，下次启动就知道不用再发。 */
    private boolean sendLink(UserRow user, String token) {
        boolean sent = mail.sendIfAllowed(() -> emails.setPassword(user.email(), user.displayName(), user.locale(),
            token));
        if (sent) {
            actions.record(user.companyId(), user.id(), user.id(), BOOTSTRAP_MAILED);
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
        var chars = new char[DEV_PASSWORD_LENGTH];
        for (int i = 0; i < chars.length; i++) {
            chars[i] = DEV_PASSWORD_ALPHABET.charAt(RANDOM.nextInt(DEV_PASSWORD_ALPHABET.length()));
        }
        var password = new String(chars);
        var parent = file.toAbsolutePath().getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        Files.writeString(file, """
            # 开发和 e2e 用的管理员 admin@chat.test 的密码。每次启动后端都会把账号的密码设成这里的值。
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

    /**
     * 在事务里建（或修正）邮箱是 admin@chat.test 的账号（新建的在 kunzz 里），保证密码就是 password、
     * 是管理员也是超级管理员，返回账号 id。以前 dev 公司里的 admin@dev 不管它（那家公司 V46 停用了）。
     */
    private UUID upsertDevAdmin(String password) {
        var companyId = companies.home().id();
        var existing = users.findByEmail(DEV_EMAIL);
        UUID id;
        if (existing.isEmpty()) {
            id = users.insertActive(companyId, DEV_EMAIL, DEV_DISPLAY_NAME, "zh-CN", encoder.encode(password),
                "superadmin");
            users.setPlatformAdmin(id, true);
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
            if (!row.platformAdmin()) {
                users.setPlatformAdmin(id, true);
            }
        }
        // 开发账号直接算同意了当前的隐私说明，e2e 和种子脚本登录后不用先点同意
        if (!consents.hasAccepted(id, policyVersion)) {
            consents.accept(id, policyVersion);
        }
        return id;
    }
}
