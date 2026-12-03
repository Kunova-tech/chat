package app.chat.conversation.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class MessageRepository {

    record MessageRow(UUID id, UUID conversationId, long seq, UUID senderId, UUID clientMsgId, String body,
                      UUID threadRootId, Instant editedAt, Instant deletedAt, Instant createdAt) {
    }

    private static final String SELECT = """
        SELECT id, conversation_id, seq, sender_id, client_msg_id, body, thread_root_id, edited_at, deleted_at, created_at
        FROM messages
        """;

    private final JdbcClient jdbc;

    MessageRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Optional<MessageRow> findByClientId(UUID senderId, UUID clientMsgId) {
        return jdbc.sql(SELECT + " WHERE sender_id = :sender AND client_msg_id = :client")
            .param("sender", senderId).param("client", clientMsgId)
            .query(MessageRepository::map).optional();
    }

    /**
     * 给会话取下一个 seq（ADR-0004）。这条 UPDATE 会锁住会话这一行直到事务结束，
     * 所以同一个会话里的消息一条一条地拿号，号码连续、不重复。
     */
    long nextSeq(UUID conversationId) {
        return jdbc.sql("""
                UPDATE conversations SET last_seq = last_seq + 1, last_message_at = now(), updated_at = now()
                WHERE id = :c RETURNING last_seq
                """)
            .param("c", conversationId).query(Long.class).single();
    }

    MessageRow insert(UUID teamId, UUID conversationId, long seq, UUID senderId, UUID clientMsgId, String body) {
        return jdbc.sql("""
                INSERT INTO messages (id, team_id, conversation_id, seq, sender_id, client_msg_id, body)
                VALUES (:id, :team, :c, :seq, :sender, :client, :body)
                RETURNING id, conversation_id, seq, sender_id, client_msg_id, body, thread_root_id,
                          edited_at, deleted_at, created_at
                """)
            .param("id", UUID.randomUUID()).param("team", teamId).param("c", conversationId).param("seq", seq)
            .param("sender", senderId).param("client", clientMsgId).param("body", body)
            .query(MessageRepository::map).single();
    }

    /** 最新的 limit 条，按 seq 降序。 */
    List<MessageRow> latest(UUID conversationId, int limit) {
        return jdbc.sql(SELECT + " WHERE conversation_id = :c ORDER BY seq DESC LIMIT :limit")
            .param("c", conversationId).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    /** seq 比 before 小的 limit 条，按 seq 降序。 */
    List<MessageRow> before(UUID conversationId, long before, int limit) {
        return jdbc.sql(SELECT + " WHERE conversation_id = :c AND seq < :before ORDER BY seq DESC LIMIT :limit")
            .param("c", conversationId).param("before", before).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    /** seq 比 after 大的 limit 条，按 seq 升序。 */
    List<MessageRow> after(UUID conversationId, long after, int limit) {
        return jdbc.sql(SELECT + " WHERE conversation_id = :c AND seq > :after ORDER BY seq LIMIT :limit")
            .param("c", conversationId).param("after", after).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    private static MessageRow map(ResultSet rs, int row) throws SQLException {
        return new MessageRow(
            rs.getObject("id", UUID.class),
            rs.getObject("conversation_id", UUID.class),
            rs.getLong("seq"),
            rs.getObject("sender_id", UUID.class),
            rs.getObject("client_msg_id", UUID.class),
            rs.getString("body"),
            rs.getObject("thread_root_id", UUID.class),
            instant(rs, "edited_at"),
            instant(rs, "deleted_at"),
            instant(rs, "created_at"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
