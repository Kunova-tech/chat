package app.chat.identity.internal;

import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.identity.internal.CompanyRepository.CompanyRow;
import app.chat.identity.internal.Dtos.Me;
import app.chat.identity.internal.UserTokenRepository.Purpose;
import app.chat.shared.mail.Mailer;
import app.chat.shared.web.ApiException;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 登录、找回密码、改密码（含用临时密码登录后第一次换密码）、个人资料。新人由管理员添加（AdminService）。
 * 可以有好几家公司（ADR-0025），但一个邮箱只属于一家公司，所以登录照旧只填邮箱和密码，不用选公司。
 * 公司被停用了，这家公司的人都登录不了。
 * 对外不暴露「这个邮箱有没有账号、账号是什么状态」：找不到、停用、等审核、被拒、没设密码、公司停用，
 * 登录都只说邮箱或密码不对，忘记密码都给一样的 202。
 */
@Service
class AccountService {

    static final Duration RESET_TTL = Duration.ofHours(1);
    /** 设密码链接的有效期（没设过密码的人点忘记密码、启动时建的第一个管理员）。 */
    static final Duration SETUP_TTL = Duration.ofHours(72);

    private final UserRepository users;
    private final CompanyRepository companies;
    private final UserTokenRepository tokens;
    private final ConsentRepository consents;
    private final PasswordEncoder encoder;
    private final Mailer mailer;
    private final AuthEmails emails;
    private final String policyVersion;
    /** 账号不存在时也算一次哈希，让响应时间看不出账号是否存在。 */
    private final String dummyHash;
    private final ApplicationEventPublisher events;

    AccountService(UserRepository users, CompanyRepository companies, UserTokenRepository tokens,
                   ConsentRepository consents, PasswordEncoder encoder, Mailer mailer, AuthEmails emails,
                   ApplicationEventPublisher events, @Value("${chat.privacy.policy-version}") String policyVersion) {
        this.events = events;
        this.users = users;
        this.companies = companies;
        this.tokens = tokens;
        this.consents = consents;
        this.encoder = encoder;
        this.mailer = mailer;
        this.emails = emails;
        this.policyVersion = policyVersion;
        this.dummyHash = encoder.encode("timing-equalizer-" + UUID.randomUUID());
    }

    /** 邮箱去掉前后空格、转小写：Ann@Example.test 和 ann@example.test 是同一个。登录限流也按这个算。 */
    static String normalizeEmail(String email) {
        return email.trim().toLowerCase(Locale.ROOT);
    }

    String policyVersion() {
        return policyVersion;
    }

    /**
     * 密码对、账号能用就记下登录时间、返回用户，不然一律抛 invalid_credentials。
     * 等审核、被拒、停用、公司停用的账号（还有没设密码的）也只说密码不对，不透露账号状态。
     * 密码对、但临时密码已经过期：401 temp_password_expired（密码对了才说，所以不算猜密码失败），请管理员重发。
     */
    UserRow checkLogin(String rawEmail, String password) {
        var account = findByEmail(rawEmail);
        var hash = account.map(a -> a.user().passwordHash()).orElse(null);
        boolean matches = encoder.matches(password, hash == null ? dummyHash : hash);
        if (account.isEmpty() || hash == null || !matches || !account.get().canSignIn()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "Email or password is wrong");
        }
        var user = account.get().user();
        if (tempPasswordExpired(user)) {
            throw tempPasswordExpiredError();
        }
        users.touchSignIn(user.id());
        return user;
    }

    /**
     * 按和登录一样的规则找账号，发链接：设过密码的发重设密码链接（1 小时），
     * 没设过密码的（老账号、第一个管理员）发设密码链接（72 小时），不用找管理员。
     * 找不到、不能用的账号（等审核、被拒、停用、公司停用）什么也不做，照样 202，看不出账号状态。
     */
    @Transactional
    void forgotPassword(String rawEmail) {
        findByEmail(rawEmail).filter(Account::usable).ifPresent(account -> {
            var user = account.user();
            if (user.passwordHash() == null) {
                var token = tokens.issue(user.id(), Purpose.set_password, SETUP_TTL);
                mailer.send(emails.setPassword(user.email(), user.displayName(), user.locale(), token));
            } else {
                var token = tokens.issue(user.id(), Purpose.reset_password, RESET_TTL);
                mailer.send(emails.resetPassword(user.email(), user.displayName(), user.locale(), token));
            }
        });
    }

    /** 设密码链接有效、账号能用（状态 active、公司没停用）就返回真名，打开链接不会用掉它。不然 410 token_invalid。 */
    String setupLinkName(String token) {
        return tokens.peek(token, Purpose.set_password)
            .flatMap(this::usableUser)
            .map(UserRow::displayName)
            .orElseThrow(AccountService::tokenInvalid);
    }

    /**
     * 用设密码链接设密码，返回用户（调用方接着让他登录）。链接这时才用掉；账号已经停用（发链接后、设密码前被停用）
     * 也是 410 token_invalid，不会把停用的人登录进去。设好以后不再要求改密码（setOwnPassword），记下登录时间。
     * 出错时事务回滚，链接没被用掉。
     */
    @Transactional
    UserRow setPasswordWithLink(String token, String newPassword) {
        var user = tokens.consume(token, Purpose.set_password)
            .flatMap(this::usableUser)
            .orElseThrow(AccountService::tokenInvalid);
        users.setOwnPassword(user.id(), encoder.encode(newPassword));
        users.touchSignIn(user.id());
        return users.findById(user.id()).orElseThrow();
    }

    /** 账号能用（状态 active、公司没停用，不管有没有密码）就返回这一行。 */
    private Optional<UserRow> usableUser(UUID userId) {
        return users.findById(userId).map(user -> new Account(user, company(user))).filter(Account::usable)
            .map(Account::user);
    }

    /**
     * 用重设链接设新密码，返回用户。能打开链接说明邮箱是他的、密码也是他自己选的，
     * 所以顺便清掉老数据里的「必须改密码」和临时密码的过期时间（setOwnPassword）。
     */
    @Transactional
    UserRow resetPassword(String token, String newPassword) {
        var userId = tokens.consume(token, Purpose.reset_password)
            .flatMap(this::usableUser)
            .map(UserRow::id)
            .orElseThrow(AccountService::tokenInvalid);
        users.setOwnPassword(userId, encoder.encode(newPassword));
        return users.findById(userId).orElseThrow();
    }

    @Transactional
    void changePassword(UUID userId, String currentPassword, String newPassword) {
        var user = users.findById(userId).orElseThrow();
        if (user.passwordHash() == null || !encoder.matches(currentPassword, user.passwordHash())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "wrong_password", "Current password is wrong");
        }
        users.setOwnPassword(userId, encoder.encode(newPassword));
    }

    /**
     * 用临时密码登录以后第一次设自己的密码。
     * - 已经不在必须改密码的状态（包括同时来的另一个请求刚改完）：409 password_already_set。
     * - 临时密码已经过期（会话是过期前开的，能开 30 天）：401 temp_password_expired，和登录一样，请管理员重发。
     * - 新密码就是临时密码：400 same_as_temporary，不然邮件里的临时密码就一直能用了。
     */
    @Transactional
    void setInitialPassword(UUID userId, String newPassword) {
        var user = users.findById(userId).orElseThrow();
        if (!user.mustChangePassword()) {
            throw passwordAlreadySet();
        }
        if (tempPasswordExpired(user)) {
            throw tempPasswordExpiredError();
        }
        if (user.passwordHash() != null && encoder.matches(newPassword, user.passwordHash())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "same_as_temporary",
                "New password must be different from the temporary one");
        }
        if (!users.replaceTempPassword(userId, encoder.encode(newPassword))) {
            throw passwordAlreadySet();
        }
    }

    /** 还在用临时密码，而且已经过了期限。 */
    private static boolean tempPasswordExpired(UserRow user) {
        return user.mustChangePassword()
            && (user.tempPasswordExpiresAt() == null || !user.tempPasswordExpiresAt().isAfter(Instant.now()));
    }

    private static ApiException tempPasswordExpiredError() {
        return new ApiException(HttpStatus.UNAUTHORIZED, "temp_password_expired",
            "Temporary password has expired, ask your admin to send a new one");
    }

    static ApiException passwordAlreadySet() {
        return new ApiException(HttpStatus.CONFLICT, "password_already_set", "Password has already been set");
    }

    @Transactional
    void acceptPolicy(UUID userId, String version) {
        if (!policyVersion.equals(version)) {
            throw new ApiException(HttpStatus.CONFLICT, "policy_outdated", "Privacy policy has changed");
        }
        consents.accept(userId, version);
    }

    /**
     * 改自己的语言、深浅色、聊天背景和电话（不填的不改，电话传空字符串是清空）。
     * 名字、部门自己不能改，只有管理员能改（AdminService）。电话变了同事也收到 user.updated。
     */
    @Transactional
    Me updatePreferences(UUID userId, String locale, String theme, String wallpaper, String phone) {
        var user = users.findById(userId).orElseThrow();
        var newLocale = locale == null ? user.locale() : locale;
        var newTheme = theme == null ? user.theme() : theme;
        var newWallpaper = wallpaper == null ? user.wallpaper() : wallpaper;
        if ("photo".equals(wallpaper) && user.wallpaperKey() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "wallpaper_not_found", "Upload a picture first");
        }
        var prefsChanged = !newLocale.equals(user.locale()) || !newTheme.equals(user.theme())
            || !Objects.equals(newWallpaper, user.wallpaper());
        if (prefsChanged) {
            users.updatePreferences(userId, newLocale, newTheme, newWallpaper);
        }
        var newPhone = phone == null ? user.phone() : Dtos.emptyToNull(phone);
        var phoneChanged = !Objects.equals(newPhone, user.phone());
        if (phoneChanged) {
            users.updatePhone(userId, newPhone);
        }
        if (prefsChanged || phoneChanged) {
            events.publishEvent(new ProfileChanged(userId, user.displayName(), newLocale, newTheme, newWallpaper,
                WallpaperService.url(user.wallpaperKey()), false,
                AvatarService.url(user.id(), user.avatarKey()), false, phoneChanged));
        }
        return me(userId);
    }

    Me me(UUID userId) {
        var user = users.findById(userId)
            .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "unauthenticated", "Sign in first"));
        return new Me(user.id(), user.email(), user.displayName(), user.locale(), user.theme(),
            consents.hasAccepted(user.id(), policyVersion), company(user).name(),
            user.superadmin() ? "superadmin" : "employee", AvatarService.url(user.id(), user.avatarKey()),
            user.department(), user.departments(), user.phone(), user.mustChangePassword(),
            user.platformAdmin(), CoverService.url(user.id(), user.coverKey()), user.wallpaper(),
            WallpaperService.url(user.wallpaperKey()));
    }

    /** 找到的账号和它的公司。 */
    private record Account(UserRow user, CompanyRow company) {

        /**
         * 账号能用（状态 active、公司没停用），不管设没设密码。能收忘记密码和设密码的链接。
         * 公司停用了，拿着以前的设密码链接也进不来。
         */
        boolean usable() {
            return user.status() == AccountStatus.active && company.disabledAt() == null;
        }

        /** 能用、而且设了密码：能登录。 */
        boolean canSignIn() {
            return usable() && user.passwordHash() != null;
        }
    }

    /**
     * 按邮箱（先规范化）找账号，不管状态（被拒的申请不算）和公司：邮箱全局唯一（V46），最多一个。
     * 公司停用的检查在 Account.usable。
     */
    private Optional<Account> findByEmail(String rawEmail) {
        return users.findByEmail(normalizeEmail(rawEmail)).map(user -> new Account(user, company(user)));
    }

    private CompanyRow company(UserRow user) {
        return companies.findById(user.companyId()).orElseThrow();
    }

    private static ApiException tokenInvalid() {
        return new ApiException(HttpStatus.GONE, "token_invalid", "This link is invalid or has expired");
    }
}
