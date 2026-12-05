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
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 登录、找回密码、改密码、个人资料。新人申请见 ApplicationService。
 * 登录名是「用户名@公司ID」，还没有用户名的老账号用邮箱。
 * 对外不暴露「这个登录名有没有账号、账号是什么状态」：找不到、停用、等审核、被拒、公司停用，
 * 登录都只说用户名或密码不对，忘记密码都给一样的 202。
 */
@Service
class AccountService {

    static final Duration RESET_TTL = Duration.ofHours(1);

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

    static String normalizeEmail(String email) {
        return email.trim().toLowerCase(Locale.ROOT);
    }

    /** 登录名去掉前后空格、转小写：HMS@Kunzz 和 hms@kunzz 是同一个。限流也按这个算。 */
    static String normalizeLogin(String login) {
        return login.trim().toLowerCase(Locale.ROOT);
    }

    String policyVersion() {
        return policyVersion;
    }

    /**
     * 密码对、账号能用就记下登录时间、返回用户，不然一律抛 invalid_credentials。
     * 等审核、被拒、停用、公司停用的账号（还有没设密码的）也只说密码不对，不透露账号状态。
     * 密码对、但临时密码已经过期：抛 temp_password_expired（密码对了才说，所以不算猜密码失败）。
     * 还在用临时密码却没有过期时间的，当作已经过期（宁可让管理员重发，也不让临时密码一直能用）。
     */
    UserRow checkLogin(String rawLogin, String password) {
        var account = findByLogin(normalizeLogin(rawLogin));
        var hash = account.map(a -> a.user().passwordHash()).orElse(null);
        boolean matches = encoder.matches(password, hash == null ? dummyHash : hash);
        if (account.isEmpty() || hash == null || !matches || !account.get().canSignIn()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "Username or password is wrong");
        }
        var user = account.get().user();
        if (user.mustChangePassword() && (user.tempPasswordExpiresAt() == null
            || !user.tempPasswordExpiresAt().isAfter(Instant.now()))) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "temp_password_expired",
                "Temporary password has expired, ask your admin to send a new one");
        }
        users.touchSignIn(user.id());
        return user;
    }

    /**
     * 按和登录一样的规则找账号，发重设密码的邮件。还在用临时密码的账号不能这样绕过过期时间：409 temp_password_unchanged。
     * 找不到、不能登录的账号（等审核、被拒、停用、公司停用）什么也不做，照样 202。
     */
    @Transactional
    void forgotPassword(String rawLogin) {
        findByLogin(normalizeLogin(rawLogin)).filter(Account::canSignIn).ifPresent(account -> {
            var user = account.user();
            if (user.mustChangePassword()) {
                throw new ApiException(HttpStatus.CONFLICT, "temp_password_unchanged",
                    "Still using the temporary password, ask your admin to send a new one");
            }
            var token = tokens.issue(user.id(), Purpose.reset_password, RESET_TTL);
            mailer.send(emails.resetPassword(user.email(), user.displayName(), user.locale(), token));
        });
    }

    /** 这个账号的登录名（规范化以后的）：有用户名就是 hms@kunzz，老账号是邮箱。 */
    String loginName(UserRow user) {
        return user.username() == null ? user.email() : username(user, company(user));
    }

    /**
     * 用重设链接设新密码，返回用户。能打开链接说明邮箱是他的、密码也是他自己选的，
     * 所以顺便清掉「必须改密码」和临时密码的过期时间（链接发出以后管理员又重发了临时密码时，不然会被锁在外面）。
     */
    @Transactional
    UserRow resetPassword(String token, String newPassword) {
        var userId = tokens.consume(token, Purpose.reset_password).orElseThrow(AccountService::tokenInvalid);
        users.setOwnPassword(userId, encoder.encode(newPassword));
        return users.findById(userId).orElseThrow();
    }

    @Transactional
    void changePassword(UUID userId, String currentPassword, String newPassword) {
        var user = users.findById(userId).orElseThrow();
        if (user.passwordHash() == null || !encoder.matches(currentPassword, user.passwordHash())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "wrong_password", "Current password is wrong");
        }
        users.updatePassword(userId, encoder.encode(newPassword));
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
        if (user.tempPasswordExpiresAt() == null || !user.tempPasswordExpiresAt().isAfter(Instant.now())) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "temp_password_expired",
                "Temporary password has expired, ask your admin to send a new one");
        }
        if (user.passwordHash() != null && encoder.matches(newPassword, user.passwordHash())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "same_as_temporary",
                "New password must be different from the temporary one");
        }
        if (!users.replaceTempPassword(userId, encoder.encode(newPassword))) {
            throw passwordAlreadySet();
        }
    }

    private static ApiException passwordAlreadySet() {
        return new ApiException(HttpStatus.CONFLICT, "password_already_set", "Password has already been set");
    }

    @Transactional
    void acceptPolicy(UUID userId, String version) {
        if (!policyVersion.equals(version)) {
            throw new ApiException(HttpStatus.CONFLICT, "policy_outdated", "Privacy policy has changed");
        }
        consents.accept(userId, version);
    }

    /** 改自己的语言和深浅色（不填的不改）。名字自己不能改，只有超级管理员能改（AdminService.rename）。 */
    @Transactional
    Me updatePreferences(UUID userId, String locale, String theme) {
        var user = users.findById(userId).orElseThrow();
        var newLocale = locale == null ? user.locale() : locale;
        var newTheme = theme == null ? user.theme() : theme;
        if (!newLocale.equals(user.locale()) || !newTheme.equals(user.theme())) {
            users.updatePreferences(userId, newLocale, newTheme);
            events.publishEvent(new ProfileChanged(userId, user.displayName(), newLocale, newTheme, false,
                AvatarService.url(user.id(), user.avatarKey()), false));
        }
        return me(userId);
    }

    Me me(UUID userId) {
        var user = users.findById(userId)
            .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "unauthenticated", "Sign in first"));
        var company = company(user);
        return new Me(user.id(), user.email(), user.displayName(), user.locale(), user.theme(),
            consents.hasAccepted(user.id(), policyVersion),
            user.username() == null ? null : username(user, company), company.name(), company.code(), user.mustChangePassword(),
            user.superadmin() ? "superadmin" : "employee", user.platformAdmin(),
            AvatarService.url(user.id(), user.avatarKey()));
    }

    /** 找到的账号和它的公司。 */
    private record Account(UserRow user, CompanyRow company) {

        /** 账号能用、设了密码、公司没停用。 */
        boolean canSignIn() {
            return user.status() == AccountStatus.active && user.passwordHash() != null && company.disabledAt() == null;
        }
    }

    /**
     * 按登录名找账号（登录名已经规范化）。@ 后面没有点、而且是一家存在的公司 → 按这家公司的用户名找，不管状态；
     * 不然当邮箱，只找 kunzz 里还没有用户名的能用的老账号（见 UserRepository.findLegacyByEmail）。
     */
    private Optional<Account> findByLogin(String login) {
        int at = login.lastIndexOf('@');
        if (at > 0 && login.indexOf('.', at) < 0) {
            var company = companies.findByCode(login.substring(at + 1));
            if (company.isPresent()) {
                return users.findByUsername(company.get().id(), login.substring(0, at))
                    .map(user -> new Account(user, company.get()));
            }
        }
        return users.findLegacyByEmail(login).map(user -> new Account(user, company(user)));
    }

    private CompanyRow company(UserRow user) {
        return companies.findById(user.companyId()).orElseThrow();
    }

    private static String username(UserRow user, CompanyRow company) {
        return user.username() + "@" + company.code();
    }

    private static ApiException tokenInvalid() {
        return new ApiException(HttpStatus.GONE, "token_invalid", "This link is invalid or has expired");
    }
}
