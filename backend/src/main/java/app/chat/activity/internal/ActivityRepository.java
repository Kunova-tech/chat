package app.chat.activity.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** activity_items 表（V31）。 */
@Repository
class ActivityRepository {

    static final String MENTION = "mention";
    static final String REPLY = "reply";
    static final String REACTION = "reaction";
    static final String CALENDAR_INVITE = "calendar_invite";
    static final String TEAM_ADDED = "team_added";
    static final String FILE_SHARED = "file_shared";
    static final String FILE_COMMENT = "file_comment";
    static final String RELEASE = "release";

    record Row(UUID id, UUID userId, String kind, UUID actorId, UUID conversationId, UUID teamId, UUID messageId,
               Long messageSeq, String emoji, UUID eventId, Instant createdAt, Instant readAt, UUID driveItemId, UUID releaseId) {

        boolean read() {
            return readAt != null;
        }

        boolean aboutMessage() {
            return messageId != null;
        }
    }

    /** 要新记的一条（id 和时间由仓库补）。 */
    record NewItem(UUID userId, String kind, UUID actorId, UUID conversationId, UUID teamId, UUID messageId,
                   Long messageSeq, String emoji, UUID eventId, UUID driveItemId, UUID releaseId) {

        NewItem(UUID userId, String kind, UUID actorId, UUID conversationId, UUID teamId, UUID messageId,
                Long messageSeq, String emoji, UUID eventId, UUID driveItemId) {
            this(userId, kind, actorId, conversationId, teamId, messageId, messageSeq, emoji, eventId, driveItemId, null);
        }

        NewItem(UUID userId, String kind, UUID actorId, UUID conversationId, UUID teamId, UUID messageId,
                Long messageSeq, String emoji, UUID eventId) {
            this(userId, kind, actorId, conversationId, teamId, messageId, messageSeq, emoji, eventId, null);
        }
    }

    private static final String COLUMNS = """
        id, user_id, kind, actor_id, conversation_id, team_id, message_id, message_seq, emoji, event_id, created_at,
        read_at, drive_item_id, release_id
        """;

    private final JdbcClient jdbc;

    ActivityRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 记一条。同一个人对同一条消息点表情只留最新的一条：已经有就换成新的表情、时间提前到现在、重新算未读。
     * 同一个日历事件的邀请也只留一条：移出名单再邀请，更新原来那条，不会冒出两条。
     */
    Row insert(NewItem item) {
        var conflict = CALENDAR_INVITE.equals(item.kind()) ? """
            ON CONFLICT (user_id, event_id) WHERE kind = 'calendar_invite'
            DO UPDATE SET actor_id = EXCLUDED.actor_id, created_at = EXCLUDED.created_at, read_at = NULL
            """ : REACTION.equals(item.kind()) ? """
            ON CONFLICT (user_id, message_id, actor_id) WHERE kind = 'reaction'
            DO UPDATE SET emoji = EXCLUDED.emoji, created_at = EXCLUDED.created_at, read_at = NULL
            """ : "";
        return jdbc.sql("""
                INSERT INTO activity_items (id, user_id, kind, actor_id, conversation_id, team_id, message_id,
                    message_seq, emoji, event_id, drive_item_id, release_id, created_at)
                VALUES (:id, :user, :kind, :actor, :conversation, :team, :message, :seq, :emoji, :event, :drive, :release,
                        clock_timestamp())
                """ + conflict + " RETURNING " + COLUMNS)
            .param("id", UUID.randomUUID()).param("user", item.userId()).param("kind", item.kind())
            .param("actor", item.actorId(), Types.OTHER).param("conversation", item.conversationId(), Types.OTHER)
            .param("team", item.teamId(), Types.OTHER).param("message", item.messageId(), Types.OTHER)
            .param("seq", item.messageSeq(), Types.BIGINT).param("emoji", item.emoji(), Types.VARCHAR)
            .param("event", item.eventId(), Types.OTHER).param("drive", item.driveItemId(), Types.OTHER)
            .param("release", item.releaseId(), Types.OTHER)
            .query(ActivityRepository::map).single();
    }

    Optional<Row> find(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM activity_items WHERE id = :id").param("id", id)
            .query(ActivityRepository::map).optional();
    }

    /** 新的在前。kind 不为 null 时只要这一种。cursor 是上一页最后一条（不含），为 null 从头开始。 */
    List<Row> page(UUID userId, boolean unreadOnly, String kind, Cursor cursor, int limit) {
        var sql = new StringBuilder("SELECT " + COLUMNS + " FROM activity_items WHERE user_id = :user");
        if (unreadOnly) {
            sql.append(" AND read_at IS NULL");
        }
        if (kind != null) {
            sql.append(" AND kind = :kind");
        }
        if (cursor != null) {
            sql.append(" AND (created_at, id) < (:at, :id)");
        }
        sql.append(" ORDER BY created_at DESC, id DESC LIMIT :limit");
        var spec = jdbc.sql(sql.toString()).param("user", userId).param("limit", limit);
        if (kind != null) {
            spec = spec.param("kind", kind);
        }
        if (cursor != null) {
            spec = spec.param("at", ts(cursor.at())).param("id", cursor.id());
        }
        return spec.query(ActivityRepository::map).list();
    }

    /** 没读的全部（清理任务保证每人最多 500 条，不会太多）。 */
    List<Row> unread(UUID userId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM activity_items WHERE user_id = :user AND read_at IS NULL")
            .param("user", userId).query(ActivityRepository::map).list();
    }

    /** 标成已读；本来就读过的返回 false。 */
    boolean markRead(UUID id) {
        return jdbc.sql("UPDATE activity_items SET read_at = clock_timestamp() WHERE id = :id AND read_at IS NULL")
            .param("id", id).update() > 0;
    }

    /** 全部标成已读，返回真正改了的条数。 */
    int markAllRead(UUID userId) {
        return jdbc.sql("UPDATE activity_items SET read_at = clock_timestamp() WHERE user_id = :user AND read_at IS NULL")
            .param("user", userId).update();
    }

    /** 在聊天里读到了 seq：这个会话里 @我、回复我的、号不超过 seq 的标成已读，返回它们的 id。 */
    List<UUID> markReadInConversation(UUID userId, UUID conversationId, long seq) {
        return jdbc.sql("""
                UPDATE activity_items SET read_at = clock_timestamp()
                WHERE user_id = :user AND conversation_id = :conversation AND read_at IS NULL
                  AND kind IN ('mention', 'reply') AND message_seq <= :seq
                RETURNING id
                """)
            .param("user", userId).param("conversation", conversationId).param("seq", seq)
            .query(UUID.class).list();
    }

    /**
     * 打开会话看了：这个会话里给我的消息点的表情（回应）都标成已读，返回它们的 id。
     * 表情点在旧消息上、不会让会话多出新消息，「读到的位置」不动，按位置清不掉，所以看了会话就算读了。
     */
    List<UUID> markReactionsReadInConversation(UUID userId, UUID conversationId) {
        return jdbc.sql("""
                UPDATE activity_items SET read_at = clock_timestamp()
                WHERE user_id = :user AND conversation_id = :conversation AND read_at IS NULL AND kind = 'reaction'
                RETURNING id
                """)
            .param("user", userId).param("conversation", conversationId)
            .query(UUID.class).list();
    }

    /** 自己只对自己删掉了这几条消息：和它们有关的动态删掉，返回删了的 id */
    List<UUID> removeForMessages(UUID userId, List<UUID> messageIds) {
        if (messageIds.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("DELETE FROM activity_items WHERE user_id = :user AND message_id IN (:ids) RETURNING id")
            .param("user", userId).param("ids", messageIds).query(UUID.class).list();
    }

    /** reactor 取消了在这条消息上的 emoji：给 userId 记的那条回应删掉（表情已经换成别的就不删），返回删了的 id */
    List<UUID> removeReaction(UUID userId, UUID messageId, UUID reactorId, String emoji) {
        return jdbc.sql("""
                DELETE FROM activity_items
                WHERE user_id = :user AND kind = 'reaction' AND message_id = :message AND actor_id = :actor
                  AND emoji = :emoji
                RETURNING id
                """)
            .param("user", userId).param("message", messageId).param("actor", reactorId).param("emoji", emoji)
            .query(UUID.class).list();
    }

    /** 清空了这个会话的聊天记录到 seq：号不超过它的消息上的动态删掉，返回删了的 id */
    List<UUID> removeInConversationUpTo(UUID userId, UUID conversationId, long seq) {
        return jdbc.sql("""
                DELETE FROM activity_items
                WHERE user_id = :user AND conversation_id = :conversation AND message_seq <= :seq
                RETURNING id
                """)
            .param("user", userId).param("conversation", conversationId).param("seq", seq)
            .query(UUID.class).list();
    }

    /** 清理：超过 cutoff 的删掉；每人只留最新的 keep 条。返回一共删了多少条。 */
    int cleanup(Instant cutoff, int keep) {
        int old = jdbc.sql("DELETE FROM activity_items WHERE created_at < :cutoff").param("cutoff", ts(cutoff)).update();
        int extra = jdbc.sql("""
                DELETE FROM activity_items WHERE id IN (
                    SELECT id FROM (
                        SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY created_at DESC, id DESC) AS rn
                        FROM activity_items) ranked
                    WHERE rn > :keep)
                """)
            .param("keep", keep).update();
        return old + extra;
    }

    /** 翻页的位置：上一页最后一条的时间和 id。 */
    record Cursor(Instant at, UUID id) {

        /** 时间精确到微秒（数据库里的精度），写成「微秒数_id」。 */
        String encode() {
            long micros = at.getEpochSecond() * 1_000_000L + at.getNano() / 1000;
            return micros + "_" + id;
        }

        static Cursor decode(String text) {
            if (text == null || text.isBlank()) {
                return null;
            }
            try {
                int split = text.indexOf('_');
                long micros = Long.parseLong(text.substring(0, split));
                var id = UUID.fromString(text.substring(split + 1));
                return new Cursor(Instant.ofEpochSecond(Math.floorDiv(micros, 1_000_000L),
                    Math.floorMod(micros, 1_000_000L) * 1000), id);
            } catch (RuntimeException e) {
                return null;
            }
        }
    }

    private static OffsetDateTime ts(Instant at) {
        return OffsetDateTime.ofInstant(at, ZoneOffset.UTC);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static Row map(ResultSet rs, int row) throws SQLException {
        long seq = rs.getLong("message_seq");
        Long messageSeq = rs.wasNull() ? null : seq;
        return new Row(rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class), rs.getString("kind"),
            rs.getObject("actor_id", UUID.class), rs.getObject("conversation_id", UUID.class),
            rs.getObject("team_id", UUID.class), rs.getObject("message_id", UUID.class), messageSeq,
            rs.getString("emoji"), rs.getObject("event_id", UUID.class), instant(rs, "created_at"),
            instant(rs, "read_at"), rs.getObject("drive_item_id", UUID.class),
            rs.getObject("release_id", UUID.class));
    }
}
