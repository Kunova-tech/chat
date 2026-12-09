package app.chat.identity.internal;

import app.chat.identity.internal.UserTokenRepository.Purpose;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * 临时密码：管理员添加员工、重发临时密码、改了还没换过密码的人的邮箱时生成，只写进邮件。
 * 10 位，去掉容易看错的字（0 O 1 l I i o L），72 小时过期。数据库只存哈希（就存在 password_hash），
 * 不写日志、接口不返回。用它登录以后只能先换成自己的密码（PasswordChangeGate）。
 */
@Component
class TempPasswords {

    static final Duration TTL = Duration.ofHours(72);
    static final int LENGTH = 10;
    static final String ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

    private static final SecureRandom RANDOM = new SecureRandom();

    private final UserRepository users;
    private final UserTokenRepository tokens;
    private final PasswordEncoder encoder;

    TempPasswords(UserRepository users, UserTokenRepository tokens, PasswordEncoder encoder) {
        this.users = users;
        this.tokens = tokens;
        this.encoder = encoder;
    }

    /** 随机的 10 位临时密码。 */
    static String generate() {
        var chars = new char[LENGTH];
        for (int i = 0; i < LENGTH; i++) {
            chars[i] = ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length()));
        }
        return new String(chars);
    }

    /** 新发的临时密码：明文只用来写邮件。toString 不带密码，免得不小心打进日志。 */
    record Issued(String password, Instant expiresAt) {

        @Override
        public String toString() {
            return "Issued[expiresAt=" + expiresAt + "]";
        }
    }

    /**
     * 给这个账号发一个新的临时密码：旧密码作废，回到「必须改密码」，72 小时后过期；
     * 还没用的设密码、重设密码链接也作废（不然拿旧链接就能绕过临时密码）。
     * 要在调用方的事务里调；邮件等事务提交以后再发。
     */
    Issued issue(UUID userId) {
        var password = generate();
        var expires = Instant.now().plus(TTL);
        users.setTempPassword(userId, encoder.encode(password), expires);
        tokens.revoke(userId, Purpose.set_password);
        tokens.revoke(userId, Purpose.reset_password);
        return new Issued(password, expires);
    }
}
