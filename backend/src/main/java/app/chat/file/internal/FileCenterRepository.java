package app.chat.file.internal;

import app.chat.shared.web.ApiException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * 「文件」页：我所在的所有聊天和频道里发出去的文件，跨会话查。
 * 看得到的规则和会话里的「文件」分页一样（{@link AttachmentRepository#shared}）：是会话成员；不算语音消息、撤回了的、
 * 自己只对自己删掉的、清空聊天记录之前的。不是成员的会话一律查不到，所以别家公司的文件也查不到
 */
@Repository
class FileCenterRepository {

    /** 一个文件，带上哪条消息、谁发的、在哪个会话、我收藏了没有 */
    record Row(UUID id, String fileName, String mimeType, long size, Integer width, Integer height, boolean thumbnail,
               UUID messageId, long seq, UUID senderId, String senderName, UUID conversationId, String conversationType,
               UUID teamId, boolean starred, Instant createdAt) {
    }

    /** 左边栏的数字 */
    record Counts(long received, long mine, long starred) {
    }

    /** 「按同事看」：谁发过几个文件给我（不算我自己），最近一次是什么时候 */
    record SenderCount(UUID userId, String displayName, long count, Instant latest) {
    }

    /** 「按聊天和频道看」「常去的聊天」：哪个会话里有几个文件 */
    record ConversationCount(UUID conversationId, String type, UUID teamId, long count, Instant latest) {
    }

    /** 筛选条件，都可以不给 */
    record Filter(Scope scope, FileType type, String query, UUID senderId, UUID conversationId) {
    }

    /** 范围：全部、收到的（别人发的）、我发的、收藏 */
    enum Scope {
        ALL(""),
        RECEIVED(" AND m.sender_id <> :user"),
        MINE(" AND m.sender_id = :user"),
        STARRED(" AND s.user_id IS NOT NULL");

        final String sql;

        Scope(String sql) {
            this.sql = sql;
        }

        static Scope parse(String value) {
            if (value == null || value.isEmpty()) {
                return ALL;
            }
            return switch (value) {
                case "all" -> ALL;
                case "received" -> RECEIVED;
                case "mine" -> MINE;
                case "starred" -> STARRED;
                default -> throw invalid("scope must be all, received, mine or starred");
            };
        }
    }

    /**
     * 类型：按 mime 分。上传时图片和视频按文件头认，别的按扩展名定了 mime（AttachmentService.byExtension），
     * 所以 Word 都是 application/msword，Excel 都是 application/vnd.ms-excel，PowerPoint 都是 application/vnd.ms-powerpoint
     */
    enum FileType {
        DOCUMENTS("a.mime_type IN ('application/msword', 'text/plain')"),
        SPREADSHEETS("a.mime_type = 'application/vnd.ms-excel'"),
        PRESENTATIONS("a.mime_type = 'application/vnd.ms-powerpoint'"),
        PDF("a.mime_type = 'application/pdf'"),
        IMAGES("a.mime_type LIKE 'image/%'"),
        VIDEOS("a.mime_type LIKE 'video/%'"),
        // 旧的「图片和视频」：已经装好的桌面版、App 还会传
        MEDIA("(a.mime_type LIKE 'image/%' OR a.mime_type LIKE 'video/%')"),
        OTHER(null);

        final String sql;

        FileType(String sql) {
            this.sql = sql;
        }

        String where() {
            if (this != OTHER) {
                return " AND " + sql;
            }
            var any = new StringBuilder();
            for (var type : values()) {
                if (type != OTHER) {
                    any.append(any.isEmpty() ? "" : " OR ").append(type.sql);
                }
            }
            return " AND NOT (" + any + ")";
        }

        static FileType parse(String value) {
            if (value == null || value.isEmpty()) {
                return null;
            }
            return switch (value) {
                case "documents" -> DOCUMENTS;
                case "spreadsheets" -> SPREADSHEETS;
                case "presentations" -> PRESENTATIONS;
                case "pdf" -> PDF;
                case "images" -> IMAGES;
                case "videos" -> VIDEOS;
                case "media" -> MEDIA;
                case "other" -> OTHER;
                default -> throw invalid("type must be documents, spreadsheets, presentations, pdf, images, videos, media or other");
            };
        }
    }

    /** 我看得到的文件。:user 是谁在看 */
    private static final String VISIBLE = """
        FROM attachments a
        JOIN messages m ON m.id = a.message_id
        JOIN conversation_members cm ON cm.conversation_id = a.conversation_id AND cm.user_id = :user
        JOIN conversations c ON c.id = a.conversation_id
        LEFT JOIN users u ON u.id = m.sender_id
        LEFT JOIN file_stars s ON s.attachment_id = a.id AND s.user_id = :user
        WHERE a.duration_ms IS NULL AND m.deleted_at IS NULL
          AND m.seq > coalesce(cm.cleared_seq, 0)
          AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.user_id = :user AND h.message_id = m.id)
        """;

    private final JdbcClient jdbc;

    FileCenterRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 新的在前（按消息发出的时间）；beforeAt / beforeId 是上一页最后一个（翻下一页） */
    List<Row> list(UUID userId, Filter filter, Instant beforeAt, UUID beforeId, int limit) {
        var sql = new StringBuilder("""
            SELECT a.id, a.file_name, a.mime_type, a.size_bytes, a.width, a.height, a.thumb_key,
                   m.id AS message_id, m.seq, m.sender_id, u.display_name, m.created_at,
                   a.conversation_id, c.type, c.team_id, s.user_id IS NOT NULL AS starred
            """).append(VISIBLE).append(filter.scope().sql);
        if (filter.type() != null) {
            sql.append(filter.type().where());
        }
        if (filter.query() != null) {
            sql.append(" AND (a.file_name ILIKE :pattern ESCAPE '!' OR u.display_name ILIKE :pattern ESCAPE '!')");
        }
        if (filter.senderId() != null) {
            sql.append(" AND m.sender_id = :sender");
        }
        if (filter.conversationId() != null) {
            sql.append(" AND a.conversation_id = :c");
        }
        if (beforeAt != null) {
            sql.append(" AND (m.created_at, a.id) < (:beforeAt, :beforeId)");
        }
        sql.append(" ORDER BY m.created_at DESC, a.id DESC LIMIT :limit");
        var statement = jdbc.sql(sql.toString()).param("user", userId).param("limit", limit);
        if (filter.query() != null) {
            statement = statement.param("pattern", "%" + escape(filter.query()) + "%");
        }
        if (filter.senderId() != null) {
            statement = statement.param("sender", filter.senderId());
        }
        if (filter.conversationId() != null) {
            statement = statement.param("c", filter.conversationId());
        }
        if (beforeAt != null) {
            statement = statement.param("beforeAt", OffsetDateTime.ofInstant(beforeAt, ZoneOffset.UTC))
                .param("beforeId", beforeId);
        }
        return statement.query((rs, i) -> new Row(
            rs.getObject("id", UUID.class),
            rs.getString("file_name"),
            rs.getString("mime_type"),
            rs.getLong("size_bytes"),
            (Integer) rs.getObject("width"),
            (Integer) rs.getObject("height"),
            rs.getString("thumb_key") != null || rs.getString("mime_type").startsWith("image/"),
            rs.getObject("message_id", UUID.class),
            rs.getLong("seq"),
            rs.getObject("sender_id", UUID.class),
            rs.getString("display_name"),
            rs.getObject("conversation_id", UUID.class),
            rs.getString("type"),
            rs.getObject("team_id", UUID.class),
            rs.getBoolean("starred"),
            rs.getObject("created_at", OffsetDateTime.class).toInstant())).list();
    }

    Counts counts(UUID userId) {
        return jdbc.sql("""
                SELECT count(*) FILTER (WHERE m.sender_id <> :user) AS received,
                       count(*) FILTER (WHERE m.sender_id = :user) AS mine,
                       count(*) FILTER (WHERE s.user_id IS NOT NULL) AS starred
                """ + VISIBLE)
            .param("user", userId)
            .query((rs, i) -> new Counts(rs.getLong("received"), rs.getLong("mine"), rs.getLong("starred")))
            .single();
    }

    /** 给我发过文件的人，发得多的在前 */
    List<SenderCount> senders(UUID userId, int limit) {
        return jdbc.sql("""
                SELECT m.sender_id, max(u.display_name) AS display_name, count(*) AS n, max(m.created_at) AS latest
                """ + VISIBLE + """
                  AND m.sender_id <> :user
                GROUP BY m.sender_id
                ORDER BY n DESC, latest DESC
                LIMIT :limit
                """)
            .param("user", userId).param("limit", limit)
            .query((rs, i) -> new SenderCount(rs.getObject("sender_id", UUID.class), rs.getString("display_name"),
                rs.getLong("n"), rs.getObject("latest", OffsetDateTime.class).toInstant()))
            .list();
    }

    /** 有文件的会话，文件多的在前 */
    List<ConversationCount> conversations(UUID userId, int limit) {
        return jdbc.sql("""
                SELECT a.conversation_id, max(c.type) AS type, (array_agg(c.team_id))[1] AS team_id,
                       count(*) AS n, max(m.created_at) AS latest
                """ + VISIBLE + """
                GROUP BY a.conversation_id
                ORDER BY n DESC, latest DESC
                LIMIT :limit
                """)
            .param("user", userId).param("limit", limit)
            .query((rs, i) -> new ConversationCount(rs.getObject("conversation_id", UUID.class), rs.getString("type"),
                rs.getObject("team_id", UUID.class), rs.getLong("n"),
                rs.getObject("latest", OffsetDateTime.class).toInstant()))
            .list();
    }

    /** 这个文件我看不看得到（收藏前先查） */
    boolean visible(UUID userId, UUID attachmentId) {
        return jdbc.sql("SELECT count(*) " + VISIBLE + " AND a.id = :id")
            .param("user", userId).param("id", attachmentId)
            .query(Long.class).single() > 0;
    }

    void star(UUID userId, UUID attachmentId) {
        jdbc.sql("INSERT INTO file_stars (user_id, attachment_id) VALUES (:user, :id) ON CONFLICT DO NOTHING")
            .param("user", userId).param("id", attachmentId).update();
    }

    void unstar(UUID userId, UUID attachmentId) {
        jdbc.sql("DELETE FROM file_stars WHERE user_id = :user AND attachment_id = :id")
            .param("user", userId).param("id", attachmentId).update();
    }

    /** 用户输入里的 % 和 _ 按普通字符搜（SQL 里用 ! 当转义符） */
    static String escape(String query) {
        return query.replace("!", "!!").replace("%", "!%").replace("_", "!_");
    }

    private static ApiException invalid(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", message);
    }
}
