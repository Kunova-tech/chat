package app.chat.realtime.internal;

import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * 每个人自己设的在线状态（表 presence_choices）。没设就是「有空」，按有没有在用自动算。
 * 第一次用时把整张表读进内存（人不多、改得少），之后读内存、改的时候同时写库。只有一个后端实例（ADR-0007）。
 */
@Repository
class PresenceChoices {

    /** 自己能选的状态（「有空」不在这里：就是没有记录） */
    enum Choice {
        BUSY, DND, BRB, AWAY, OFFLINE;

        String value() {
            return name().toLowerCase();
        }

        /** 页面传来的值；auto（有空）和不认识的都是 null */
        static Choice parse(String value) {
            if (value == null) {
                return null;
            }
            for (var choice : values()) {
                if (choice.value().equals(value)) {
                    return choice;
                }
            }
            return null;
        }
    }

    private final JdbcClient jdbc;
    private volatile Map<UUID, Choice> cache;

    PresenceChoices(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 测试用：不连数据库，只记在内存里 */
    static PresenceChoices inMemory() {
        var choices = new PresenceChoices(null);
        choices.cache = new ConcurrentHashMap<>();
        return choices;
    }

    Optional<Choice> of(UUID userId) {
        return Optional.ofNullable(all().get(userId));
    }

    /** 设状态；null 是回到「有空」（删掉记录） */
    void set(UUID userId, Choice choice) {
        var map = all();
        if (jdbc != null) {
            if (choice == null) {
                jdbc.sql("DELETE FROM presence_choices WHERE user_id = :user").param("user", userId).update();
            } else {
                jdbc.sql("""
                        INSERT INTO presence_choices (user_id, status) VALUES (:user, :status)
                        ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()
                        """)
                    .param("user", userId)
                    .param("status", choice.value())
                    .update();
            }
        }
        if (choice == null) {
            map.remove(userId);
        } else {
            map.put(userId, choice);
        }
    }

    private Map<UUID, Choice> all() {
        var map = cache;
        if (map == null) {
            synchronized (this) {
                map = cache;
                if (map == null) {
                    map = new ConcurrentHashMap<>();
                    for (var row : jdbc.sql("SELECT user_id, status FROM presence_choices")
                        .query((rs, n) -> Map.entry(rs.getObject("user_id", UUID.class), rs.getString("status")))
                        .list()) {
                        var choice = Choice.parse(row.getValue());
                        if (choice != null) {
                            map.put(row.getKey(), choice);
                        }
                    }
                    cache = map;
                }
            }
        }
        return map;
    }
}
