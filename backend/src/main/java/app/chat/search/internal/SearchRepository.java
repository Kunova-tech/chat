package app.chat.search.internal;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class SearchRepository {

    /** 一条搜索结果。fileName：是附件文件名匹配上时，匹配的那个文件名；teamId：私聊和小群没有团队，为 null */
    record Hit(UUID messageId, UUID conversationId, UUID teamId, long seq, UUID senderId, String body, String fileName,
               Instant createdAt) {
    }

    private final JdbcClient jdbc;

    SearchRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 我所在的所有会话（频道、私聊、小群）里搜；只按会话成员过滤。 */
    List<Hit> search(UUID userId, String query, UUID conversationId, UUID before, int limit) {
        var sql = new StringBuilder("""
            SELECT m.id, m.conversation_id, m.team_id, m.seq, m.sender_id, m.body, m.created_at,
                   (SELECT a.file_name FROM attachments a
                    WHERE a.message_id = m.id AND a.file_name ILIKE :pattern ESCAPE '!'
                    ORDER BY a.position LIMIT 1) AS file_name
            FROM messages m
            JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = :user
            WHERE m.deleted_at IS NULL AND m.system_event IS NULL AND m.call_info IS NULL
              AND m.seq > cm.cleared_seq
              AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.user_id = :user AND h.message_id = m.id)
              AND (m.body ILIKE :pattern ESCAPE '!'
                   OR EXISTS (SELECT 1 FROM attachments a
                              WHERE a.message_id = m.id AND a.file_name ILIKE :pattern ESCAPE '!'))
            """);
        if (conversationId != null) {
            sql.append(" AND m.conversation_id = :c");
        }
        if (before != null) {
            sql.append(" AND (m.created_at, m.id) < (SELECT created_at, id FROM messages WHERE id = :before)");
        }
        sql.append(" ORDER BY m.created_at DESC, m.id DESC LIMIT :limit");
        var statement = jdbc.sql(sql.toString())
            .param("user", userId).param("pattern", "%" + escape(query) + "%")
            .param("limit", limit);
        if (conversationId != null) {
            statement = statement.param("c", conversationId);
        }
        if (before != null) {
            statement = statement.param("before", before);
        }
        return statement.query((rs, i) -> new Hit(
            rs.getObject("id", UUID.class),
            rs.getObject("conversation_id", UUID.class),
            rs.getObject("team_id", UUID.class),
            rs.getLong("seq"),
            rs.getObject("sender_id", UUID.class),
            rs.getString("body"),
            rs.getString("file_name"),
            rs.getObject("created_at", OffsetDateTime.class).toInstant())).list();
    }

    /** 用户输入里的 % 和 _ 按普通字符搜（SQL 里用 ! 当转义符） */
    static String escape(String query) {
        return query.replace("!", "!!").replace("%", "!%").replace("_", "!_");
    }
}
