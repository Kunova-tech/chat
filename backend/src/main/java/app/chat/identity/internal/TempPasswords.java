package app.chat.identity.internal;

import app.chat.identity.internal.UserTokenRepository.Purpose;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * 临时密码：批准申请、重发临时密码、平台管理员建超级管理员时生成，只写进邮件。
 * 12 位，去掉容易看错的字（0 O 1 l I i o L），72 小时过期。数据库只存哈希（就存在 password_hash），
 * 不写日志、接口不返回。用它登录以后只能去改密码。
 */
@Component
class TempPasswords {

    static final Duration TTL = Duration.ofHours(72);
    static final int LENGTH = 12;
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

    /** 随机的 12 位临时密码。 */
    static String generate() {
        return generate(LENGTH);
    }

    /** 用同一套不容易看错的字随机生成 length 位（开发用的平台管理员密码要长一点）。 */
    static String generate(int length) {
        var chars = new char[length];
        for (int i = 0; i < length; i++) {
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
     * 还没用的重设密码链接也作废（不然拿旧链接就能绕过临时密码）。
     * 要在调用方的事务里调；邮件等事务提交以后再发。
     */
    Issued issue(UUID userId) {
        var password = generate();
        var expires = Instant.now().plus(TTL);
        users.setTempPassword(userId, encoder.encode(password), expires);
        tokens.revoke(userId, Purpose.reset_password);
        return new Issued(password, expires);
    }
}
