package app.chat.work.internal;

import java.util.Collection;
import java.util.HashSet;
import java.util.OptionalLong;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 表 work_accounts、work_marks、work_feed（V89）。 */
@Repository
class WorkRepository {

    private final JdbcClient jdbc;

    WorkRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // ---- 谁有「工作」这一格

    boolean hasAccount(UUID userId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM work_accounts WHERE user_id = :user)").param("user", userId)
            .query(Boolean.class).single();
    }

    Set<UUID> accounts() {
        return new HashSet<>(jdbc.sql("SELECT user_id FROM work_accounts").query(UUID.class).list());
    }

    /** 换成现在的名单，返回多出来和少掉的人（他们的竖栏要变）。 */
    Set<UUID> replaceAccounts(Collection<UUID> now) {
        var changed = accounts();
        var gone = new HashSet<>(changed);
        gone.removeAll(now);
        var added = new HashSet<>(now);
        added.removeAll(changed);
        if (!gone.isEmpty()) {
            jdbc.sql("DELETE FROM work_accounts WHERE user_id IN (:gone)").param("gone", gone).update();
            jdbc.sql("DELETE FROM work_marks WHERE user_id IN (:gone)").param("gone", gone).update();
        }
        for (var userId : added) {
            jdbc.sql("INSERT INTO work_accounts (user_id) VALUES (:user) ON CONFLICT DO NOTHING").param("user", userId).update();
        }
        added.addAll(gone);
        return added;
    }

    // ---- 红点

    int counted(UUID userId) {
        return jdbc.sql("SELECT count(*) FROM work_marks WHERE user_id = :user AND counted").param("user", userId)
            .query(Integer.class).single();
    }

    Set<UUID> marked(UUID userId) {
        return new HashSet<>(jdbc.sql("SELECT item_id FROM work_marks WHERE user_id = :user").param("user", userId)
            .query(UUID.class).list());
    }

    void mark(UUID userId, UUID itemId) {
        jdbc.sql("""
                INSERT INTO work_marks (user_id, item_id) VALUES (:user, :item)
                ON CONFLICT (user_id, item_id) DO UPDATE SET counted = true, marked_at = now()
                """)
            .param("user", userId).param("item", itemId).update();
    }

    /** 这一项又有新变化：别人的红点（比如另一位 Head 的「等你验收」）已经过时了。返回哪些人的没了。 */
    Set<UUID> unmarkOthers(UUID itemId, Collection<UUID> keep) {
        return new HashSet<>(jdbc.sql("DELETE FROM work_marks WHERE item_id = :item AND NOT user_id = ANY(:keep) RETURNING user_id")
            .param("item", itemId).param("keep", keep.toArray(UUID[]::new)).query(UUID.class).list());
    }

    boolean unmark(UUID userId, UUID itemId) {
        return jdbc.sql("DELETE FROM work_marks WHERE user_id = :user AND item_id = :item")
            .param("user", userId).param("item", itemId).update() > 0;
    }

    /** 打开了「工作」：数字没了，红点还在，要点开那一项才没。 */
    boolean seen(UUID userId) {
        return jdbc.sql("UPDATE work_marks SET counted = false WHERE user_id = :user AND counted").param("user", userId).update() > 0;
    }

    /** 已经不在他那张表里的（拿掉了、交接走了、验收完很久的）不留着。 */
    void keepOnly(UUID userId, Collection<UUID> items) {
        jdbc.sql("DELETE FROM work_marks WHERE user_id = :user AND NOT item_id = ANY(:items) AND marked_at < now() - interval '1 minute'")
            .param("user", userId).param("items", items.toArray(UUID[]::new)).update();
    }

    // ---- 同步到哪里

    OptionalLong lastEvent() {
        return jdbc.sql("SELECT last_event FROM work_feed").query(Long.class).optional().map(OptionalLong::of).orElse(OptionalLong.empty());
    }

    void startFrom(long event) {
        jdbc.sql("INSERT INTO work_feed (last_event) VALUES (:event) ON CONFLICT DO NOTHING").param("event", event).update();
    }

    /** 两台服务器同时拿到同一段时只有一台能往前走，不会通知两遍。 */
    boolean advance(long from, long to) {
        return jdbc.sql("UPDATE work_feed SET last_event = :to WHERE last_event = :from").param("from", from).param("to", to).update() > 0;
    }
}
