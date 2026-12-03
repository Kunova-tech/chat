package app.chat.identity.internal;

import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.security.Tokens;
import app.chat.shared.web.ApiException;
import java.time.Duration;
import org.springframework.stereotype.Component;

/**
 * 登录失败限速：同一邮箱失败 5 次、或同一 IP 失败 20 次，锁 15 分钟。
 * 发邮件限速：同一邮箱每小时 5 封，同一 IP 每小时 30 封。
 * Redis 的 key 里只放邮箱的哈希。
 */
@Component
class LoginThrottle {

    static final int EMAIL_FAILURES = 5;
    static final int IP_FAILURES = 20;
    static final Duration LOCK = Duration.ofMinutes(15);

    private final RateLimiter limiter;

    LoginThrottle(RateLimiter limiter) {
        this.limiter = limiter;
    }

    void checkLogin(String email, String ip) {
        long wait = Math.max(
            limiter.retryAfter(emailKey(email), EMAIL_FAILURES),
            limiter.retryAfter(ipKey(ip), IP_FAILURES));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
    }

    void loginFailed(String email, String ip) {
        limiter.record(emailKey(email), EMAIL_FAILURES, LOCK, LOCK);
        limiter.record(ipKey(ip), IP_FAILURES, LOCK, LOCK);
    }

    void loginSucceeded(String email) {
        limiter.clear(emailKey(email));
    }

    void checkMail(String email, String ip) {
        long wait = Math.max(
            limiter.acquire("mail:email:" + Tokens.sha256(email), 5, Duration.ofHours(1)),
            limiter.acquire("mail:ip:" + ip, 30, Duration.ofHours(1)));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
    }

    private static String emailKey(String email) {
        return "login:email:" + Tokens.sha256(email);
    }

    private static String ipKey(String ip) {
        return "login:ip:" + ip;
    }
}
