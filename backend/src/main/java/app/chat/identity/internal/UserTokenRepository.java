package app.chat.identity.internal;

import app.chat.shared.security.Tokens;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 邮箱验证、重设密码的一次性令牌。只存哈希。 */
@Repository
class UserTokenRepository {

    enum Purpose { verify_email, reset_password }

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

    /** 作废这个用户同类的、还没用的令牌（比如发临时密码时，旧的重设密码链接不能再用）。 */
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
}
