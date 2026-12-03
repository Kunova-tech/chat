package app.chat.identity.internal;

import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.identity.internal.Dtos.Me;
import app.chat.identity.internal.UserTokenRepository.Purpose;
import app.chat.shared.mail.Mailer;
import app.chat.shared.web.ApiException;
import java.time.Duration;
import java.util.Locale;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 注册、验证邮箱、登录、找回密码、改密码。
 * 对外不暴露「这个邮箱有没有注册」：注册、重发验证、忘记密码对任何邮箱都给一样的回应。
 */
@Service
class AccountService {

    static final Duration VERIFY_TTL = Duration.ofHours(24);
    static final Duration RESET_TTL = Duration.ofHours(1);

    private final UserRepository users;
    private final UserTokenRepository tokens;
    private final ConsentRepository consents;
    private final PasswordEncoder encoder;
    private final Mailer mailer;
    private final AuthEmails emails;
    private final String policyVersion;
    /** 邮箱不存在时也算一次哈希，让响应时间看不出邮箱是否存在。 */
    private final String dummyHash;
    private final ApplicationEventPublisher events;

    AccountService(UserRepository users, UserTokenRepository tokens, ConsentRepository consents,
                   PasswordEncoder encoder, Mailer mailer, AuthEmails emails, ApplicationEventPublisher events,
                   @Value("${chat.privacy.policy-version}") String policyVersion) {
        this.events = events;
        this.users = users;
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

    String policyVersion() {
        return policyVersion;
    }

    @Transactional
    void register(String rawEmail, String password, String displayName, String acceptedPolicy, String locale,
                  String next) {
        if (!policyVersion.equals(acceptedPolicy)) {
            throw new ApiException(HttpStatus.CONFLICT, "policy_outdated", "Privacy policy has changed");
        }
        var email = normalizeEmail(rawEmail);
        var lang = locale == null ? "zh-CN" : locale;
        var existing = users.findByEmail(email);
        if (existing.isPresent()) {
            var user = existing.get();
            if (user.verified()) {
                mailer.send(emails.alreadyRegistered(email, user.displayName(), user.locale()));
            } else {
                var token = tokens.issue(user.id(), Purpose.verify_email, VERIFY_TTL);
                mailer.send(emails.verify(email, user.displayName(), user.locale(), token, next));
            }
            return;
        }
        var name = displayName.trim();
        var id = users.insert(email, encoder.encode(password), name, lang);
        consents.accept(id, policyVersion);
        var token = tokens.issue(id, Purpose.verify_email, VERIFY_TTL);
        mailer.send(emails.verify(email, name, lang, token, next));
    }

    @Transactional
    void resendVerification(String rawEmail) {
        users.findByEmail(normalizeEmail(rawEmail))
            .filter(user -> !user.verified())
            .ifPresent(user -> {
                var token = tokens.issue(user.id(), Purpose.verify_email, VERIFY_TTL);
                mailer.send(emails.verify(user.email(), user.displayName(), user.locale(), token, null));
            });
    }

    @Transactional
    UUID verifyEmail(String token) {
        var userId = tokens.consume(token, Purpose.verify_email).orElseThrow(AccountService::tokenInvalid);
        users.markVerified(userId);
        return userId;
    }

    /** 密码对返回用户；密码不对抛 invalid_credentials；邮箱未验证抛 email_not_verified。 */
    UserRow checkPassword(String rawEmail, String password) {
        var user = users.findByEmail(normalizeEmail(rawEmail));
        var hash = user.map(UserRow::passwordHash).orElse(dummyHash);
        boolean matches = encoder.matches(password, hash == null ? dummyHash : hash);
        if (user.isEmpty() || hash == null || !matches) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "Email or password is wrong");
        }
        if (!user.get().verified()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "email_not_verified", "Verify your email first");
        }
        return user.get();
    }

    @Transactional
    void forgotPassword(String rawEmail) {
        users.findByEmail(normalizeEmail(rawEmail)).ifPresent(user -> {
            var token = tokens.issue(user.id(), Purpose.reset_password, RESET_TTL);
            mailer.send(emails.resetPassword(user.email(), user.displayName(), user.locale(), token));
        });
    }

    /** 设新密码。能收到邮件说明邮箱是他的，所以顺便标记为已验证。返回用户。 */
    @Transactional
    UserRow resetPassword(String token, String newPassword) {
        var userId = tokens.consume(token, Purpose.reset_password).orElseThrow(AccountService::tokenInvalid);
        users.updatePassword(userId, encoder.encode(newPassword));
        users.markVerified(userId);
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

    @Transactional
    void acceptPolicy(UUID userId, String version) {
        if (!policyVersion.equals(version)) {
            throw new ApiException(HttpStatus.CONFLICT, "policy_outdated", "Privacy policy has changed");
        }
        consents.accept(userId, version);
    }

    @Transactional
    Me updateProfile(UUID userId, String displayName, String locale, String theme) {
        var user = users.findById(userId).orElseThrow();
        var name = displayName == null ? user.displayName() : displayName.trim();
        var newLocale = locale == null ? user.locale() : locale;
        var newTheme = theme == null ? user.theme() : theme;
        users.updateProfile(userId, name, newLocale, newTheme);
        boolean nameChanged = !name.equals(user.displayName());
        if (nameChanged || !newLocale.equals(user.locale()) || !newTheme.equals(user.theme())) {
            events.publishEvent(new ProfileChanged(userId, name, newLocale, newTheme, nameChanged));
        }
        return me(userId);
    }

    Me me(UUID userId) {
        var user = users.findById(userId)
            .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "unauthenticated", "Sign in first"));
        return new Me(user.id(), user.email(), user.displayName(), user.locale(), user.theme(),
            consents.hasAccepted(user.id(), policyVersion));
    }

    private static ApiException tokenInvalid() {
        return new ApiException(HttpStatus.GONE, "token_invalid", "This link is invalid or has expired");
    }
}
