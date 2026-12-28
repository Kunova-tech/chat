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
                         Integer durationMs, String waveform, Integer videoMs, boolean round, Instant createdAt) {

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
               size_bytes, width, height, duration_ms, waveform, video_ms, round, created_at
        FROM attachments
        """;

    private final JdbcClient jdbc;

    AttachmentRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    void insert(AttachmentRow row) {
        jdbc.sql("""
                INSERT INTO attachments (id, team_id, conversation_id, uploader_id, object_key, thumb_key, file_name,
                                         mime_type, size_bytes, width, height, duration_ms, waveform, video_ms, round)
                VALUES (:id, :team, :c, :uploader, :key, :thumb, :name, :mime, :size, :w, :h, :ms, :wave, :video, :round)
                """)
            .param("id", row.id()).param("team", row.teamId()).param("c", row.conversationId())
            .param("uploader", row.uploaderId()).param("key", row.objectKey()).param("thumb", row.thumbKey())
            .param("name", row.fileName()).param("mime", row.mimeType()).param("size", row.size())
            .param("w", row.width()).param("h", row.height())
            .param("ms", row.durationMs()).param("wave", row.waveform()).param("video", row.videoMs())
            .param("round", row.round())
            .update();
    }

    /** 直接挂在消息上的新附件（转发时复制出来的） */
    void insertAttached(AttachmentRow row, int position) {
        jdbc.sql("""
                INSERT INTO attachments (id, team_id, conversation_id, message_id, position, uploader_id, object_key,
                                         thumb_key, file_name, mime_type, size_bytes, width, height, duration_ms, waveform, video_ms, round)
                VALUES (:id, :team, :c, :m, :p, :uploader, :key, :thumb, :name, :mime, :size, :w, :h, :ms, :wave, :video, :round)
                """)
            .param("id", row.id()).param("team", row.teamId()).param("c", row.conversationId())
            .param("m", row.messageId()).param("p", position)
            .param("uploader", row.uploaderId()).param("key", row.objectKey()).param("thumb", row.thumbKey())
            .param("name", row.fileName()).param("mime", row.mimeType()).param("size", row.size())
            .param("w", row.width()).param("h", row.height())
            .param("ms", row.durationMs()).param("wave", row.waveform()).param("video", row.videoMs())
            .param("round", row.round())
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

    /** 删掉记录，返回要从硬盘上删的 key（原文件、缩略图、播放版、预览） */
    List<String> deleteForMessage(UUID messageId) {
        return keys(jdbc.sql("DELETE FROM attachments WHERE message_id = :m RETURNING object_key, thumb_key, play_key, preview_key")
            .param("m", messageId));
    }

    List<String> deleteUnclaimedBefore(Instant cutoff) {
        return keys(jdbc.sql("""
                DELETE FROM attachments WHERE message_id IS NULL AND created_at < :cutoff
                RETURNING object_key, thumb_key, play_key, preview_key
                """)
            .param("cutoff", OffsetDateTime.ofInstant(cutoff, java.time.ZoneOffset.UTC)));
    }

    /** 团队删除前：这个团队所有附件的 key（记录会跟着团队级联删掉） */
    List<String> keysForTeam(UUID teamId) {
        return keys(jdbc.sql("SELECT object_key, thumb_key, play_key, preview_key FROM attachments WHERE team_id = :team")
            .param("team", teamId));
    }

    /** 删公司前：这些人上传的所有附件的 key（记录会跟着账号级联删掉） */
    List<String> keysForUploaders(java.util.Collection<UUID> uploaderIds) {
        return keys(jdbc.sql("SELECT object_key, thumb_key, play_key, preview_key FROM attachments WHERE uploader_id = ANY(:users)")
            .param("users", uploaderIds.toArray(UUID[]::new)));
    }

    /** 频道删除前：这个频道所有附件的 key（记录会跟着频道级联删掉） */
    List<String> keysForConversation(UUID conversationId) {
        return keys(jdbc.sql("SELECT object_key, thumb_key, play_key, preview_key FROM attachments WHERE conversation_id = :c")
            .param("c", conversationId));
    }

    private static List<String> keys(JdbcClient.StatementSpec statement) {
        var keys = new ArrayList<String>();
        statement.query(rs -> {
            keys.add(rs.getString(1));
            for (int column = 2; column <= 4; column++) {
                if (rs.getString(column) != null) {
                    keys.add(rs.getString(column));
                }
            }
        });
        return keys;
    }

    // ---- 在聊天里打开（AttachmentPreviews）：转好的 PDF 或读好的表格 ----

    Optional<String> previewKey(UUID id) {
        return jdbc.sql("SELECT preview_key FROM attachments WHERE id = :id AND preview_key IS NOT NULL")
            .param("id", id).query(String.class).optional();
    }

    /** 记下做好的预览；已经有了、或者附件没了返回 false，调用方删掉自己那份 */
    boolean setPreview(UUID id, String key) {
        return jdbc.sql("UPDATE attachments SET preview_key = :key WHERE id = :id AND preview_key IS NULL")
            .param("id", id).param("key", key).update() == 1;
    }

    List<AttachmentRow> sentByIds(Collection<UUID> ids) {
        return ids.isEmpty() ? List.of() : jdbc.sql(SELECT + " WHERE id IN (:ids) AND message_id IS NOT NULL")
            .param("ids", ids).query(AttachmentRepository::map).list();
    }

    // ---- 视频的播放版（VideoPlays）、图片的屏幕版（ImageViews，V66）：都记在 play_* 里 ----

    /** 一个附件的播放版（图片是屏幕版）：做好了 key、size 有值；state 见 V57（不用做的是 null） */
    record Play(String key, Long size, String state) {

        static final Play NONE = new Play(null, null, null);

        boolean ready() {
            return "done".equals(state) && key != null;
        }
    }

    /** 排着队等转的一个视频：原文件的 key 和大小 */
    record PendingPlay(UUID id, String objectKey, long size) {
    }

    Play play(UUID id) {
        return jdbc.sql("SELECT play_key, play_size, play_state FROM attachments WHERE id = :id")
            .param("id", id)
            .query((rs, i) -> new Play(rs.getString(1), (Long) rs.getObject(2), rs.getString(3)))
            .optional().orElse(Play.NONE);
    }

    /** 排进转码的队 */
    void queuePlay(UUID id) {
        jdbc.sql("UPDATE attachments SET play_state = 'pending' WHERE id = :id").param("id", id).update();
    }

    /** 下一个要转的（刚发的先转：大家正等着看，补转老视频时也不挡新的） */
    Optional<PendingPlay> nextPendingPlay() {
        return jdbc.sql("""
                SELECT id, object_key, size_bytes FROM attachments
                WHERE play_state = 'pending' AND mime_type NOT LIKE 'image/%' ORDER BY created_at DESC LIMIT 1
                """)
            .query((rs, i) -> new PendingPlay(rs.getObject(1, UUID.class), rs.getString(2), rs.getLong(3)))
            .optional();
    }

    /** 下一张要做屏幕版的图片（ImageViews）：新发的先做，再补以前的 */
    Optional<PendingPlay> nextPendingView() {
        return jdbc.sql("""
                SELECT id, object_key, size_bytes FROM attachments
                WHERE play_state = 'pending' AND mime_type LIKE 'image/%' ORDER BY created_at DESC LIMIT 1
                """)
            .query((rs, i) -> new PendingPlay(rs.getObject(1, UUID.class), rs.getString(2), rs.getLong(3)))
            .optional();
    }

    /** 转好了：记下播放版。附件在转的时候被删了（或者不在排队了）返回 false，调用方删掉播放版的文件 */
    boolean finishPlay(UUID id, String key, long size) {
        return jdbc.sql("""
                UPDATE attachments SET play_key = :key, play_size = :size, play_state = 'done'
                WHERE id = :id AND play_state = 'pending'
                """)
            .param("id", id).param("key", key).param("size", size)
            .update() == 1;
    }

    /** 不用转（skipped）或者转不出来（failed） */
    void endPlay(UUID id, String state) {
        jdbc.sql("UPDATE attachments SET play_state = :state WHERE id = :id AND play_state = 'pending'")
            .param("id", id).param("state", state)
            .update();
    }

    /** 转发、复制出来的附件：播放版跟着原来的（转好的已经复制了一份文件，key 是新的） */
    void setPlay(UUID id, Play play) {
        jdbc.sql("UPDATE attachments SET play_key = :key, play_size = :size, play_state = :state WHERE id = :id")
            .param("id", id).param("key", play.key()).param("size", play.size()).param("state", play.state())
            .update();
    }

    /** 会话里发过的一个文件，带上是哪条消息、谁发的、消息什么时候发的 */
    record SharedRow(AttachmentRow attachment, UUID messageId, long seq, UUID senderId, Instant sentAt) {
    }

    /** 列哪些：分类；sender 有值时只要这个人发的；oldestFirst 旧的在前；cursor 有值时接着上一页最后一条消息的 seq 往后翻；name 有值时只要文件名里有这几个字的 */
    record SharedQuery(SharedKind kind, UUID sender, boolean oldestFirst, Long cursor, String name) {

        String pattern() {
            return name == null || name.isBlank() ? null : "%" + FileCenterRepository.escape(name.strip()) + "%";
        }
    }

    /** 这个会话里这个人看得到的文件：不算语音消息、撤回了的、自己删掉的、清空之前的 */
    private static final String SHARED_FROM = """
        FROM attachments a
        JOIN messages m ON m.id = a.message_id
        JOIN conversation_members cm ON cm.conversation_id = a.conversation_id AND cm.user_id = :user
        WHERE a.conversation_id = :c AND a.duration_ms IS NULL AND m.deleted_at IS NULL
          AND m.seq > coalesce(cm.cleared_seq, 0)
          AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.user_id = :user AND h.message_id = m.id)
          AND (CAST(:pattern AS text) IS NULL OR a.file_name ILIKE :pattern ESCAPE '!')
        """;

    List<SharedRow> shared(UUID conversationId, UUID userId, SharedQuery query, int limit) {
        return jdbc.sql("""
                SELECT a.id, a.team_id, a.conversation_id, a.message_id, a.uploader_id, a.object_key, a.thumb_key,
                       a.file_name, a.mime_type, a.size_bytes, a.width, a.height, a.duration_ms, a.waveform,
                       a.video_ms, a.round, a.created_at, m.seq, m.sender_id, m.created_at AS sent_at
                """ + SHARED_FROM + query.kind().sql + """
                  AND (CAST(:sender AS uuid) IS NULL OR m.sender_id = :sender)
                  AND (CAST(:cursor AS bigint) IS NULL OR m.seq %s :cursor)
                ORDER BY m.seq %s, a.position
                LIMIT :limit
                """.formatted(query.oldestFirst() ? ">" : "<", query.oldestFirst() ? "ASC" : "DESC"))
            .param("c", conversationId).param("user", userId).param("sender", query.sender())
            .param("cursor", query.cursor()).param("pattern", query.pattern()).param("limit", limit)
            .query((rs, i) -> new SharedRow(map(rs, i), rs.getObject("message_id", UUID.class), rs.getLong("seq"),
                rs.getObject("sender_id", UUID.class), rs.getObject("sent_at", OffsetDateTime.class).toInstant()))
            .list();
    }

    /** 上面那些文件一共几个（会话头部「文件 12」） */
    long countShared(UUID conversationId, UUID userId, SharedQuery query) {
        return jdbc.sql("SELECT count(*) " + SHARED_FROM + query.kind().sql
                + " AND (CAST(:sender AS uuid) IS NULL OR m.sender_id = :sender)")
            .param("c", conversationId).param("user", userId).param("sender", query.sender())
            .param("pattern", query.pattern())
            .query(Long.class).single();
    }

    /** 某个人在某一刻钟里发了几个 */
    record SharedCount(UUID senderId, Instant quarter, long count) {
    }

    /**
     * 按发送人、按每 15 分钟数一遍。再合成哪一天由服务里按看的人的时区算：所有时区和 UTC 都差整数个 15 分钟，
     * 不用数据库的时区表（它认识的名字和 Java 的不完全一样）
     */
    List<SharedCount> countSharedByQuarter(UUID conversationId, UUID userId, SharedQuery query) {
        return jdbc.sql("SELECT m.sender_id, floor(extract(epoch FROM m.created_at) / 900)::bigint AS quarter, count(*) AS n "
                + SHARED_FROM + query.kind().sql + " GROUP BY 1, 2")
            .param("c", conversationId).param("user", userId).param("pattern", query.pattern())
            .query((rs, i) -> new SharedCount(rs.getObject("sender_id", UUID.class),
                Instant.ofEpochSecond(rs.getLong("quarter") * 900), rs.getLong("n")))
            .list();
    }

    /** 会话「文件」分页里的分类：全部、媒体（图片和视频）、文件（别的） */
    enum SharedKind {
        ALL(""),
        MEDIA(" AND (a.mime_type LIKE 'image/%' OR a.mime_type LIKE 'video/%')\n"),
        FILES(" AND a.mime_type NOT LIKE 'image/%' AND a.mime_type NOT LIKE 'video/%'\n");

        final String sql;

        SharedKind(String sql) {
            this.sql = sql;
        }

        /** 地址里的 kind：不给是全部；media、files；别的 400 */
        static SharedKind parse(String value) {
            if (value == null || value.isEmpty()) {
                return ALL;
            }
            return switch (value) {
                case "media" -> MEDIA;
                case "files" -> FILES;
                default -> throw new app.chat.shared.web.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "validation_failed", "kind must be media or files");
            };
        }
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
            (Integer) rs.getObject("video_ms"),
            rs.getBoolean("round"),
            rs.getObject("created_at", OffsetDateTime.class).toInstant());
    }
}
