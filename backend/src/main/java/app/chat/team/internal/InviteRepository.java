package app.chat.team.internal;

import app.chat.shared.security.Tokens;
import app.chat.team.Role;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 邀请链接。数据库只存令牌的 SHA-256。 */
@Repository
class InviteRepository {

    record InviteRow(UUID id, UUID teamId, Role role, UUID createdBy, Instant expiresAt, Integer maxUses,
                     int usedCount, Instant revokedAt, Instant createdAt, boolean expired) {

        String status() {
            if (revokedAt != null) {
                return "revoked";
            }
            if (expired) {
                return "expired";
            }
            if (maxUses != null && usedCount >= maxUses) {
                return "used_up";
            }
            return "active";
        }

        boolean usable() {
            return "active".equals(status());
        }
    }

    private static final String COLUMNS = """
        id, team_id, role, created_by, expires_at, max_uses, used_count, revoked_at, created_at,
        expires_at <= now() AS expired
        """;

    private final JdbcClient jdbc;

    InviteRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 返回新邀请的 ID 和令牌明文。 */
    Created create(UUID teamId, Role role, UUID createdBy, int expiresInHours, Integer maxUses) {
        var id = UUID.randomUUID();
        var token = Tokens.random(24);
        jdbc.sql("""
                INSERT INTO invites (id, team_id, token_hash, role, created_by, expires_at, max_uses)
                VALUES (:id, :team, :hash, :role, :user, now() + make_interval(hours => :hours), :max)
                """)
            .param("id", id).param("team", teamId).param("hash", Tokens.sha256(token))
            .param("role", role.value()).param("user", createdBy)
            .param("hours", expiresInHours).param("max", maxUses)
            .update();
        return new Created(id, token);
    }

    record Created(UUID id, String token) {
    }

    Optional<InviteRow> find(UUID teamId, UUID inviteId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM invites WHERE id = :id AND team_id = :team")
            .param("id", inviteId).param("team", teamId)
            .query(InviteRepository::map).optional();
    }

    Optional<InviteRow> findByToken(String token, boolean forUpdate) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM invites WHERE token_hash = :hash" + (forUpdate ? " FOR UPDATE" : ""))
            .param("hash", Tokens.sha256(token))
            .query(InviteRepository::map).optional();
    }

    List<InviteRow> list(UUID teamId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM invites WHERE team_id = :team ORDER BY created_at DESC LIMIT 200")
            .param("team", teamId)
            .query(InviteRepository::map).list();
    }

    void revoke(UUID inviteId) {
        jdbc.sql("UPDATE invites SET revoked_at = coalesce(revoked_at, now()) WHERE id = :id")
            .param("id", inviteId).update();
    }

    void incrementUse(UUID inviteId) {
        jdbc.sql("UPDATE invites SET used_count = used_count + 1 WHERE id = :id").param("id", inviteId).update();
    }

    private static InviteRow map(ResultSet rs, int row) throws SQLException {
        var revoked = rs.getObject("revoked_at", OffsetDateTime.class);
        return new InviteRow(
            rs.getObject("id", UUID.class),
            rs.getObject("team_id", UUID.class),
            Role.parse(rs.getString("role")),
            rs.getObject("created_by", UUID.class),
            rs.getObject("expires_at", OffsetDateTime.class).toInstant(),
            rs.getObject("max_uses", Integer.class),
            rs.getInt("used_count"),
            revoked == null ? null : revoked.toInstant(),
            rs.getObject("created_at", OffsetDateTime.class).toInstant(),
            rs.getBoolean("expired"));
    }
}
