package app.chat.realtime.internal;

import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 最后在线时间（表 last_seen）：一个人变成离线时记一下，资料卡上显示。 */
@Repository
class LastSeenRepository {

    private final JdbcClient jdbc;

    LastSeenRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void record(UUID userId, Instant at) {
        jdbc.sql("""
                INSERT INTO last_seen (user_id, seen_at) VALUES (:user, :at)
                ON CONFLICT (user_id) DO UPDATE SET seen_at = GREATEST(last_seen.seen_at, EXCLUDED.seen_at)
                """)
            .param("user", userId)
            .param("at", java.sql.Timestamp.from(at))
            .update();
    }

    /** 服务器要关了：还连着的人都记成「现在」，重启后他们不至于显示成很久以前在线。 */
    void recordAll(Collection<UUID> userIds, Instant at) {
        for (var id : userIds) {
            record(id, at);
        }
    }

    Optional<Instant> find(UUID userId) {
        return jdbc.sql("SELECT seen_at FROM last_seen WHERE user_id = :user")
            .param("user", userId)
            .query(java.sql.Timestamp.class)
            .optional()
            .map(java.sql.Timestamp::toInstant);
    }

    /** 这些人各自的最后在线，没记过的不在里面。 */
    Map<UUID, Instant> findAll(Collection<UUID> userIds) {
        var found = new HashMap<UUID, Instant>();
        if (userIds.isEmpty()) {
            return found;
        }
        jdbc.sql("SELECT user_id, seen_at FROM last_seen WHERE user_id IN (:users)")
            .param("users", userIds)
            .query((rs, i) -> Map.entry(rs.getObject("user_id", UUID.class), rs.getTimestamp("seen_at").toInstant()))
            .list()
            .forEach(e -> found.put(e.getKey(), e.getValue()));
        return found;
    }
}
