package app.chat.identity.internal;

import app.chat.shared.security.Tokens;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 邮箱验证、重设密码、设密码（批准或管理员发的链接）的一次性令牌。只存哈希。 */
@Repository
class UserTokenRepository {

    enum Purpose { verify_email, reset_password, set_password }

    private final JdbcClient jdbc;

    UserTokenRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 作废这个用户同类的旧令牌，发一个新的，返回明文。 */
    String issue(UUID userId, Purpose purpose, Duration ttl) {
        revoke(userId, purpose);
        var token = Tokens.random(32);
        jdbc.sql("""
                INSERT INTO user_tokens (id, user_id, purpose, token_hash, expires_at)
                VALUES (:id, :user, :purpose, :hash, now() + make_interval(secs => :ttl))
                """)
            .param("id", UUID.randomUUID())
            .param("user", userId)
            .param("purpose", purpose.name())
            .param("hash", Tokens.sha256(token))
            .param("ttl", ttl.toSeconds())
            .update();
        return token;
    }

    /** 作废这个用户同类的、还没用的令牌（比如批准时，旧的重设密码链接不能再用）。 */
    void revoke(UUID userId, Purpose purpose) {
        jdbc.sql("""
                UPDATE user_tokens SET used_at = now()
                WHERE user_id = :user AND purpose = :purpose AND used_at IS NULL
                """)
            .param("user", userId)
            .param("purpose", purpose.name())
            .update();
    }

    /** 令牌有效就标记为已用并返回用户 ID；无效、过期、用过都返回空。 */
    Optional<UUID> consume(String token, Purpose purpose) {
        return jdbc.sql("""
                UPDATE user_tokens SET used_at = now()
                WHERE token_hash = :hash AND purpose = :purpose AND used_at IS NULL AND expires_at > now()
                RETURNING user_id
                """)
            .param("hash", Tokens.sha256(token))
            .param("purpose", purpose.name())
            .query(UUID.class)
            .optional();
    }

    /**
     * 和 consume 一样的条件，但不标记为已用：打开设密码页时先查链接还有没有效。
     * 邮箱的安全扫描（比如 Outlook）会先替人打开一次链接，不能因此把它用掉。
     */
    Optional<UUID> peek(String token, Purpose purpose) {
        return jdbc.sql("""
                SELECT user_id FROM user_tokens
                WHERE token_hash = :hash AND purpose = :purpose AND used_at IS NULL AND expires_at > now()
                """)
            .param("hash", Tokens.sha256(token))
            .param("purpose", purpose.name())
            .query(UUID.class)
            .optional();
    }

    /** 这个用户有没有这一类没用过、没过期的令牌。 */
    boolean hasLive(UUID userId, Purpose purpose) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM user_tokens
                                WHERE user_id = :user AND purpose = :purpose AND used_at IS NULL AND expires_at > now())
                """)
            .param("user", userId)
            .param("purpose", purpose.name())
            .query(Boolean.class)
            .single();
    }
}
