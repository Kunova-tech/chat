package app.chat.file.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class AttachmentRepository {

    record AttachmentRow(UUID id, UUID teamId, UUID conversationId, UUID messageId, UUID uploaderId, String objectKey,
                         String thumbKey, String fileName, String mimeType, long size, Integer width, Integer height,
                         Integer durationMs, String waveform, Instant createdAt) {

        boolean image() {
            return mimeType.startsWith("image/");
        }

        /** 视频：在页面里直接播放（带 nosniff 和 sandbox，伪装成视频的网页也不会运行） */
        boolean video() {
            return mimeType.startsWith("video/");
        }

        /** 语音消息：录音时量好了时长 */
        boolean voice() {
            return durationMs != null;
        }
    }

    private static final String SELECT = """
        SELECT id, team_id, conversation_id, message_id, uploader_id, object_key, thumb_key, file_name, mime_type,
               size_bytes, width, height, duration_ms, waveform, created_at
        FROM attachments
        """;

    private final JdbcClient jdbc;

    AttachmentRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void insert(AttachmentRow row) {
        jdbc.sql("""
                INSERT INTO attachments (id, team_id, conversation_id, uploader_id, object_key, thumb_key, file_name,
                                         mime_type, size_bytes, width, height, duration_ms, waveform)
                VALUES (:id, :team, :c, :uploader, :key, :thumb, :name, :mime, :size, :w, :h, :ms, :wave)
                """)
            .param("id", row.id()).param("team", row.teamId()).param("c", row.conversationId())
            .param("uploader", row.uploaderId()).param("key", row.objectKey()).param("thumb", row.thumbKey())
            .param("name", row.fileName()).param("mime", row.mimeType()).param("size", row.size())
            .param("w", row.width()).param("h", row.height())
            .param("ms", row.durationMs()).param("wave", row.waveform())
            .update();
    }

    /** 直接挂在消息上的新附件（转发时复制出来的） */
    void insertAttached(AttachmentRow row, int position) {
        jdbc.sql("""
                INSERT INTO attachments (id, team_id, conversation_id, message_id, position, uploader_id, object_key,
                                         thumb_key, file_name, mime_type, size_bytes, width, height, duration_ms, waveform)
                VALUES (:id, :team, :c, :m, :p, :uploader, :key, :thumb, :name, :mime, :size, :w, :h, :ms, :wave)
                """)
            .param("id", row.id()).param("team", row.teamId()).param("c", row.conversationId())
            .param("m", row.messageId()).param("p", position)
            .param("uploader", row.uploaderId()).param("key", row.objectKey()).param("thumb", row.thumbKey())
            .param("name", row.fileName()).param("mime", row.mimeType()).param("size", row.size())
            .param("w", row.width()).param("h", row.height())
            .param("ms", row.durationMs()).param("wave", row.waveform())
            .update();
    }

    Optional<AttachmentRow> find(UUID id) {
        return jdbc.sql(SELECT + " WHERE id = :id").param("id", id).query(AttachmentRepository::map).optional();
    }

    /** 挂到消息上：只有这个人在这个会话里上传、还没挂过的才行。返回是否挂上了 */
    boolean claim(UUID id, UUID messageId, UUID conversationId, UUID uploaderId, int position) {
        return jdbc.sql("""
                UPDATE attachments SET message_id = :m, position = :p
                WHERE id = :id AND conversation_id = :c AND uploader_id = :u AND message_id IS NULL
                """)
            .param("id", id).param("m", messageId).param("p", position).param("c", conversationId)
            .param("u", uploaderId)
            .update() == 1;
    }

    Map<UUID, List<AttachmentRow>> forMessages(Collection<UUID> messageIds) {
        var result = new HashMap<UUID, List<AttachmentRow>>();
        if (messageIds.isEmpty()) {
            return result;
        }
        jdbc.sql(SELECT + " WHERE message_id IN (:ids) ORDER BY position")
            .param("ids", messageIds)
            .query(AttachmentRepository::map).list()
            .forEach(row -> result.computeIfAbsent(row.messageId(), k -> new ArrayList<>()).add(row));
        return result;
    }

    /** 删掉记录，返回要从硬盘上删的 key（原文件和缩略图） */
    List<String> deleteForMessage(UUID messageId) {
        return keys(jdbc.sql("DELETE FROM attachments WHERE message_id = :m RETURNING object_key, thumb_key")
            .param("m", messageId));
    }

    List<String> deleteUnclaimedBefore(Instant cutoff) {
        return keys(jdbc.sql("""
                DELETE FROM attachments WHERE message_id IS NULL AND created_at < :cutoff
                RETURNING object_key, thumb_key
                """)
            .param("cutoff", OffsetDateTime.ofInstant(cutoff, java.time.ZoneOffset.UTC)));
    }

    /** 团队删除前：这个团队所有附件的 key（记录会跟着团队级联删掉） */
    List<String> keysForTeam(UUID teamId) {
        return keys(jdbc.sql("SELECT object_key, thumb_key FROM attachments WHERE team_id = :team")
            .param("team", teamId));
    }

    /** 频道删除前：这个频道所有附件的 key（记录会跟着频道级联删掉） */
    List<String> keysForConversation(UUID conversationId) {
        return keys(jdbc.sql("SELECT object_key, thumb_key FROM attachments WHERE conversation_id = :c")
            .param("c", conversationId));
    }

    private static List<String> keys(JdbcClient.StatementSpec statement) {
        var keys = new ArrayList<String>();
        statement.query(rs -> {
            keys.add(rs.getString(1));
            if (rs.getString(2) != null) {
                keys.add(rs.getString(2));
            }
        });
        return keys;
    }

    private static AttachmentRow map(ResultSet rs, int i) throws SQLException {
        return new AttachmentRow(
            rs.getObject("id", UUID.class),
            rs.getObject("team_id", UUID.class),
            rs.getObject("conversation_id", UUID.class),
            rs.getObject("message_id", UUID.class),
            rs.getObject("uploader_id", UUID.class),
            rs.getString("object_key"),
            rs.getString("thumb_key"),
            rs.getString("file_name"),
            rs.getString("mime_type"),
            rs.getLong("size_bytes"),
            (Integer) rs.getObject("width"),
            (Integer) rs.getObject("height"),
            (Integer) rs.getObject("duration_ms"),
            rs.getString("waveform"),
            rs.getObject("created_at", OffsetDateTime.class).toInstant());
    }
}
