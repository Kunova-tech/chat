package app.chat.identity.internal;

import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.security.Tokens;
import app.chat.shared.web.ApiException;
import java.time.Duration;
import org.springframework.stereotype.Component;

/**
 * 登录失败限速：同一登录名失败 5 次、或同一 IP 失败 20 次，锁 15 分钟。
 * 登录名是规范化以后的「用户名@公司ID」或老账号的邮箱（AccountService.normalizeLogin），大小写、空格不同算同一个。
 * 发邮件限速：管理员触发的邮件按收件人每小时 5 封（allowRecipientMail）；忘记密码、申请加入公司按 IP 每小时 30 次。
 * 忘记密码按填的登录名单独一个桶（每小时 5 次），不占收件人邮箱的桶：
 * 不然谁都能拿别人的邮箱连点忘记密码，把这个人的批准、临时密码邮件堵住。
 * Redis 的 key 里只放登录名和邮箱的哈希。
 */
@Component
class LoginThrottle {

    static final int LOGIN_FAILURES = 5;
    static final int IP_FAILURES = 20;
    static final Duration LOCK = Duration.ofMinutes(15);

    private final RateLimiter limiter;

    LoginThrottle(RateLimiter limiter) {
        this.limiter = limiter;
    }

    void checkLogin(String login, String ip) {
        long wait = Math.max(
            limiter.retryAfter(loginKey(login), LOGIN_FAILURES),
            limiter.retryAfter(ipKey(ip), IP_FAILURES));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
    }

    void loginFailed(String login, String ip) {
        limiter.record(loginKey(login), LOGIN_FAILURES, LOCK, LOCK);
        limiter.record(ipKey(ip), IP_FAILURES, LOCK, LOCK);
    }

    void loginSucceeded(String login) {
        limiter.clear(loginKey(login));
    }

    /**
     * 管理员触发的邮件（批准、重发临时密码、指定超级管理员、补用户名通知）：只按收件人算，同一邮箱每小时 5 封。
     * 不按管理员的 IP 算，不然一个人连点申请就能把整个办公室的管理员邮件堵住。
     * 返回 false 表示这一小时已经发够了，这封不发（管理员的操作照样生效，界面提示稍后重发）。
     */
    boolean allowRecipientMail(String email) {
        return limiter.acquire("mail:email:" + Tokens.sha256(email), 5, Duration.ofHours(1)) == 0;
    }

    /** 忘记密码：同一个登录名（规范化以后）每小时 5 次，和发邮件共用同一个 IP 的桶（每小时 30 次）。 */
    void checkForgot(String login, String ip) {
        long wait = Math.max(
            limiter.acquire("mail:forgot:" + Tokens.sha256(login), 5, Duration.ofHours(1)),
            limiter.acquire("mail:ip:" + ip, 30, Duration.ofHours(1)));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
    }

    /** 申请加入公司：和发邮件共用同一个 IP 的桶（每小时 30 次）。申请不发邮件，所以不按邮箱算。 */
    void checkApply(String ip) {
        long wait = limiter.acquire("mail:ip:" + ip, 30, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
    }

    private static String loginKey(String login) {
        return "login:id:" + Tokens.sha256(login);
    }

    private static String ipKey(String ip) {
        return "login:ip:" + ip;
    }
}
