package app.chat.conversation.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class MessageRepository {

    record MessageRow(UUID id, UUID teamId, UUID conversationId, long seq, long updatedSeq, UUID senderId,
                      UUID clientMsgId, String body, UUID threadRootId, int replyCount, Instant lastReplyAt,
                      boolean mentionsAll, Instant editedAt, Instant deletedAt, Instant createdAt) {

        boolean deleted() {
            return deletedAt != null;
        }
    }

    record Reaction(String emoji, List<UUID> userIds) {
    }

    private static final String SELECT = """
        SELECT id, team_id, conversation_id, seq, updated_seq, sender_id, client_msg_id, body, thread_root_id,
               reply_count, last_reply_at, mentions_all, edited_at, deleted_at, created_at
        FROM messages
        """;

    private final JdbcClient jdbc;

    MessageRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Optional<MessageRow> findById(UUID id) {
        return jdbc.sql(SELECT + " WHERE id = :id").param("id", id).query(MessageRepository::map).optional();
    }

    Optional<MessageRow> findByClientId(UUID senderId, UUID clientMsgId) {
        return jdbc.sql(SELECT + " WHERE sender_id = :sender AND client_msg_id = :client")
            .param("sender", senderId).param("client", clientMsgId)
            .query(MessageRepository::map).optional();
    }

    /**
     * 锁住会话这一行直到事务结束。编辑、撤回、表情先拿锁再看消息的当前状态，
     * 同一个会话里的改动一个一个来，取到的号和最终状态一致。
     */
    void lockConversation(UUID conversationId) {
        jdbc.sql("SELECT id FROM conversations WHERE id = :c FOR UPDATE")
            .param("c", conversationId).query(UUID.class).optional();
    }

    long lastSeq(UUID conversationId) {
        return jdbc.sql("SELECT last_seq FROM conversations WHERE id = :c")
            .param("c", conversationId).query(Long.class).single();
    }

    /**
     * 给新消息（或回复）取下一个 seq（ADR-0004）。这条 UPDATE 会锁住会话这一行直到事务结束，
     * 所以同一个会话里的号码一个一个地拿，连续、不重复。
     */
    long nextSeq(UUID conversationId) {
        return jdbc.sql("""
                UPDATE conversations SET last_seq = last_seq + 1, last_message_at = now(), updated_at = now()
                WHERE id = :c RETURNING last_seq
                """)
            .param("c", conversationId).query(Long.class).single();
    }

    /** 编辑、撤回、表情也占一个号，但不算「最近有新消息」。 */
    long nextChangeSeq(UUID conversationId) {
        return jdbc.sql("UPDATE conversations SET last_seq = last_seq + 1 WHERE id = :c RETURNING last_seq")
            .param("c", conversationId).query(Long.class).single();
    }

    MessageRow insert(UUID teamId, UUID conversationId, long seq, UUID senderId, UUID clientMsgId, String body,
                      UUID threadRootId, boolean mentionsAll) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO messages (id, team_id, conversation_id, seq, updated_seq, sender_id, client_msg_id, body,
                                      thread_root_id, mentions_all)
                VALUES (:id, :team, :c, :seq, :seq, :sender, :client, :body, :root, :all)
                """)
            .param("id", id).param("team", teamId).param("c", conversationId).param("seq", seq)
            .param("sender", senderId).param("client", clientMsgId).param("body", body)
            .param("root", threadRootId).param("all", mentionsAll)
            .update();
        return findById(id).orElseThrow();
    }

    void updateBody(UUID id, String body, boolean mentionsAll, long seq) {
        jdbc.sql("""
                UPDATE messages SET body = :body, mentions_all = :all, edited_at = now(), updated_seq = :seq
                WHERE id = :id
                """)
            .param("id", id).param("body", body).param("all", mentionsAll).param("seq", seq).update();
    }

    /** 撤回：只清空正文，留下这一行，seq 不会空出来。 */
    void markDeleted(UUID id, long seq) {
        jdbc.sql("""
                UPDATE messages SET body = '', mentions_all = false, deleted_at = now(), updated_seq = :seq
                WHERE id = :id
                """)
            .param("id", id).param("seq", seq).update();
        jdbc.sql("DELETE FROM message_reactions WHERE message_id = :id").param("id", id).update();
        jdbc.sql("DELETE FROM mentions WHERE message_id = :id").param("id", id).update();
    }

    void setUpdatedSeq(UUID id, long seq) {
        jdbc.sql("UPDATE messages SET updated_seq = :seq WHERE id = :id").param("id", id).param("seq", seq).update();
    }

    /** 主消息的回复数变了（新回复 +1，回复被撤回 -1）。 */
    void touchThreadRoot(UUID rootId, int delta, long seq) {
        jdbc.sql("""
                UPDATE messages
                SET reply_count = greatest(reply_count + :delta, 0),
                    last_reply_at = CASE WHEN :delta > 0 THEN now() ELSE last_reply_at END,
                    updated_seq = :seq
                WHERE id = :id
                """)
            .param("id", rootId).param("delta", delta).param("seq", seq).update();
    }

    /** 最新的 limit 条主消息，按 seq 降序。 */
    List<MessageRow> latestRoots(UUID conversationId, int limit) {
        return jdbc.sql(SELECT + """
                 WHERE conversation_id = :c AND thread_root_id IS NULL ORDER BY seq DESC LIMIT :limit
                """)
            .param("c", conversationId).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    /** seq 比 before 小的 limit 条主消息，按 seq 降序。 */
    List<MessageRow> rootsBefore(UUID conversationId, long before, int limit) {
        return jdbc.sql(SELECT + """
                 WHERE conversation_id = :c AND thread_root_id IS NULL AND seq < :before ORDER BY seq DESC LIMIT :limit
                """)
            .param("c", conversationId).param("before", before).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    /** 断线补齐：updated_seq 在 (after, upTo] 之间的所有消息，按 updated_seq 升序。 */
    List<MessageRow> changedAfter(UUID conversationId, long after, long upTo, int limit) {
        return jdbc.sql(SELECT + """
                 WHERE conversation_id = :c AND updated_seq > :after AND updated_seq <= :upTo
                 ORDER BY updated_seq, seq LIMIT :limit
                """)
            .param("c", conversationId).param("after", after).param("upTo", upTo).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    List<MessageRow> replies(UUID rootId, int limit) {
        return jdbc.sql(SELECT + " WHERE thread_root_id = :root ORDER BY seq LIMIT :limit")
            .param("root", rootId).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    // ---- 表情 ----

    boolean addReaction(UUID messageId, UUID teamId, UUID userId, String emoji) {
        return jdbc.sql("""
                INSERT INTO message_reactions (message_id, team_id, user_id, emoji) VALUES (:m, :team, :user, :emoji)
                ON CONFLICT DO NOTHING
                """)
            .param("m", messageId).param("team", teamId).param("user", userId).param("emoji", emoji)
            .update() == 1;
    }

    boolean removeReaction(UUID messageId, UUID userId, String emoji) {
        return jdbc.sql("DELETE FROM message_reactions WHERE message_id = :m AND user_id = :user AND emoji = :emoji")
            .param("m", messageId).param("user", userId).param("emoji", emoji).update() == 1;
    }

    /** 每条消息的表情，按第一次有人用的先后排；每个表情里的人按先后排。 */
    Map<UUID, List<Reaction>> reactions(Collection<UUID> messageIds) {
        var grouped = new HashMap<UUID, LinkedHashMap<String, List<UUID>>>();
        if (messageIds.isEmpty()) {
            return Map.of();
        }
        jdbc.sql("""
                SELECT message_id, emoji, user_id FROM message_reactions
                WHERE message_id IN (:ids) ORDER BY created_at, user_id
                """)
            .param("ids", messageIds)
            .query(rs -> {
                grouped.computeIfAbsent(rs.getObject(1, UUID.class), k -> new LinkedHashMap<>())
                    .computeIfAbsent(rs.getString(2), k -> new ArrayList<>())
                    .add(rs.getObject(3, UUID.class));
            });
        var result = new HashMap<UUID, List<Reaction>>();
        grouped.forEach((id, byEmoji) -> result.put(id,
            byEmoji.entrySet().stream().map(e -> new Reaction(e.getKey(), List.copyOf(e.getValue()))).toList()));
        return result;
    }

    // ---- @提及 ----

    void replaceMentions(UUID messageId, UUID teamId, UUID conversationId, Collection<UUID> userIds) {
        jdbc.sql("DELETE FROM mentions WHERE message_id = :m").param("m", messageId).update();
        for (var userId : userIds) {
            jdbc.sql("""
                    INSERT INTO mentions (message_id, user_id, team_id, conversation_id) VALUES (:m, :user, :team, :c)
                    ON CONFLICT DO NOTHING
                    """)
                .param("m", messageId).param("user", userId).param("team", teamId).param("c", conversationId)
                .update();
        }
    }

    Map<UUID, List<UUID>> mentionIds(Collection<UUID> messageIds) {
        var result = new HashMap<UUID, List<UUID>>();
        if (messageIds.isEmpty()) {
            return result;
        }
        jdbc.sql("SELECT message_id, user_id FROM mentions WHERE message_id IN (:ids) ORDER BY user_id")
            .param("ids", messageIds)
            .query(rs -> {
                result.computeIfAbsent(rs.getObject(1, UUID.class), k -> new ArrayList<>()).add(rs.getObject(2, UUID.class));
            });
        return result;
    }

    private static MessageRow map(ResultSet rs, int row) throws SQLException {
        return new MessageRow(
            rs.getObject("id", UUID.class),
            rs.getObject("team_id", UUID.class),
            rs.getObject("conversation_id", UUID.class),
            rs.getLong("seq"),
            rs.getLong("updated_seq"),
            rs.getObject("sender_id", UUID.class),
            rs.getObject("client_msg_id", UUID.class),
            rs.getString("body"),
            rs.getObject("thread_root_id", UUID.class),
            rs.getInt("reply_count"),
            instant(rs, "last_reply_at"),
            rs.getBoolean("mentions_all"),
            instant(rs, "edited_at"),
            instant(rs, "deleted_at"),
            instant(rs, "created_at"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
