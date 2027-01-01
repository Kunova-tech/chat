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
                         Integer durationMs, String waveform, Integer videoMs, boolean round, Instant createdAt,
                         int version, UUID editedBy, Instant editedAt, boolean compressed, Instant originalUntil) {

        /** 刚传上来的：第一版 */
        AttachmentRow(UUID id, UUID teamId, UUID conversationId, UUID messageId, UUID uploaderId, String objectKey,
                      String thumbKey, String fileName, String mimeType, long size, Integer width, Integer height,
                      Integer durationMs, String waveform, Integer videoMs, boolean round, Instant createdAt) {
            this(id, teamId, conversationId, messageId, uploaderId, objectKey, thumbKey, fileName, mimeType, size, width,
                height, durationMs, waveform, videoMs, round, createdAt, 1, null, null, false, null);
        }

        /** 这一版是谁弄的（改的人；第一版是发的人；账号没了是 null）、什么时候 */
        UUID changedBy() {
            return version == 1 ? uploaderId : editedBy;
        }

        Instant changedAt() {
            return editedAt == null ? createdAt : editedAt;
        }

        /** 同一个附件的旧一版：文件和大小换成那一版的 */
        AttachmentRow at(VersionRow old) {
            return new AttachmentRow(id, teamId, conversationId, messageId, uploaderId, old.objectKey(), null, fileName,
                mimeType, old.size(), null, null, null, null, null, false, createdAt, old.number(), old.createdBy(),
                old.createdAt(), false, null);
        }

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
               size_bytes, width, height, duration_ms, waveform, video_ms, round, created_at,
               version, edited_by, edited_at, compressed, original_until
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

    /** 挂到消息上：只有这个人在这个会话里上传、还没挂过的才行。keepOriginal 是勾了「原图」。返回是否挂上了 */
    boolean claim(UUID id, UUID messageId, UUID conversationId, UUID uploaderId, int position, boolean keepOriginal) {
        return jdbc.sql("""
                UPDATE attachments SET message_id = :m, position = :p, keep_original = :keep,
                                       original_until = CASE WHEN :keep THEN NULL ELSE original_until END
                WHERE id = :id AND conversation_id = :c AND uploader_id = :u AND message_id IS NULL
                """)
            .param("id", id).param("m", messageId).param("p", position).param("c", conversationId)
            .param("u", uploaderId).param("keep", keepOriginal)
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

    /** 一批附件的所有 key：现在这一版的（原文件、缩略图、播放版、预览）加上旧版的。gone 是选出或删掉这些附件的语句 */
    private static String keysOf(String gone) {
        return "WITH gone AS (" + gone + """
            )
            SELECT object_key, thumb_key, play_key, preview_key FROM gone
            UNION ALL
            SELECT v.object_key, NULL, NULL, v.preview_key FROM attachment_versions v JOIN gone ON gone.id = v.attachment_id
            """;
    }

    private static final String KEYS = "SELECT id, object_key, thumb_key, play_key, preview_key FROM attachments WHERE ";
    private static final String RETURNING = " RETURNING id, object_key, thumb_key, play_key, preview_key";

    /** 删掉记录，返回要从硬盘上删的 key */
    List<String> deleteForMessage(UUID messageId) {
        return keys(jdbc.sql(keysOf("DELETE FROM attachments WHERE message_id = :m" + RETURNING)).param("m", messageId));
    }

    List<String> deleteUnclaimedBefore(Instant cutoff) {
        return keys(jdbc.sql(keysOf("DELETE FROM attachments WHERE message_id IS NULL AND created_at < :cutoff" + RETURNING))
            .param("cutoff", OffsetDateTime.ofInstant(cutoff, java.time.ZoneOffset.UTC)));
    }

    /** 团队删除前：这个团队所有附件的 key（记录会跟着团队级联删掉） */
    List<String> keysForTeam(UUID teamId) {
        return keys(jdbc.sql(keysOf(KEYS + "team_id = :team")).param("team", teamId));
    }

    /** 删公司前：这些人上传的所有附件的 key（记录会跟着账号级联删掉） */
    List<String> keysForUploaders(java.util.Collection<UUID> uploaderIds) {
        return keys(jdbc.sql(keysOf(KEYS + "uploader_id = ANY(:users)")).param("users", uploaderIds.toArray(UUID[]::new)));
    }

    /** 频道删除前：这个频道所有附件的 key（记录会跟着频道级联删掉） */
    List<String> keysForConversation(UUID conversationId) {
        return keys(jdbc.sql(keysOf(KEYS + "conversation_id = :c")).param("c", conversationId));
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

    /** 某一版做好的预览；那一版没了、还没做过是空 */
    Optional<String> previewKey(UUID id, int version) {
        return jdbc.sql("""
                SELECT preview_key FROM attachments WHERE id = :id AND version = :v AND preview_key IS NOT NULL
                UNION ALL
                SELECT preview_key FROM attachment_versions WHERE attachment_id = :id AND number = :v AND preview_key IS NOT NULL
                """)
            .param("id", id).param("v", version).query(String.class).optional();
    }

    /** 记下某一版做好的预览；已经有了、或者附件没了返回 false，调用方删掉自己那份。做的时候刚好存了新版，就记到旧版上 */
    boolean setPreview(UUID id, int version, String key) {
        return jdbc.sql("UPDATE attachments SET preview_key = :key WHERE id = :id AND version = :v AND preview_key IS NULL")
            .param("id", id).param("v", version).param("key", key).update() == 1
            || jdbc.sql("""
                UPDATE attachment_versions SET preview_key = :key
                WHERE attachment_id = :id AND number = :v AND preview_key IS NULL
                """)
            .param("id", id).param("v", version).param("key", key).update() == 1;
    }

    // ---- 改过的文件的旧版（AttachmentVersions，V83）----

    /** 被换下来的一版 */
    record VersionRow(int number, String objectKey, long size, UUID createdBy, Instant createdAt) {
    }

    /** 旧版，新的在前（不含现在这一版） */
    List<VersionRow> oldVersions(UUID id) {
        return jdbc.sql("""
                SELECT number, object_key, size_bytes, created_by, created_at FROM attachment_versions
                WHERE attachment_id = :id ORDER BY number DESC
                """)
            .param("id", id)
            .query((rs, i) -> new VersionRow(rs.getInt(1), rs.getString(2), rs.getLong(3), rs.getObject(4, UUID.class),
                rs.getObject(5, OffsetDateTime.class).toInstant()))
            .list();
    }

    /** 现在这一版搬进旧版，换上新的。附件没了返回 false */
    boolean addVersion(UUID id, UUID by, String key, long size) {
        jdbc.sql("SELECT 1 FROM attachments WHERE id = :id FOR UPDATE").param("id", id).query(Integer.class).optional();
        jdbc.sql("""
                INSERT INTO attachment_versions (attachment_id, number, object_key, size_bytes, preview_key, created_by, created_at)
                SELECT id, version, object_key, size_bytes, preview_key,
                       CASE WHEN version = 1 THEN uploader_id ELSE edited_by END, coalesce(edited_at, created_at)
                FROM attachments WHERE id = :id
                """)
            .param("id", id).update();
        return jdbc.sql("""
                UPDATE attachments SET version = version + 1, object_key = :key, size_bytes = :size, preview_key = NULL,
                                       edited_by = :by, edited_at = now()
                WHERE id = :id
                """)
            .param("id", id).param("key", key).param("size", size).param("by", by).update() == 1;
    }

    /** 旧版只留最近 keep 个，返回要删的 key；第一版和被引用过的不删（没写版本的老引用都是第一版） */
    List<String> pruneVersions(UUID id, int keep) {
        return keys(jdbc.sql("""
                DELETE FROM attachment_versions v USING attachments a
                WHERE a.id = :id AND v.attachment_id = a.id AND v.number > 1 AND v.number < a.version - :keep
                  AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = a.conversation_id
                                  AND m.file_quote IS NOT NULL AND m.file_quote ->> 'attachmentId' = a.id::text
                                  AND m.file_quote ->> 'version' = v.number::text)
                RETURNING v.object_key, v.preview_key, NULL::text, NULL::text
                """)
            .param("id", id).param("keep", keep));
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

    /** 转好了：记下播放版，原片从现在起再留 7 天（勾了「原图」的一直留）。附件在转的时候被删了（或者不在排队了）返回 false，调用方删掉播放版的文件 */
    boolean finishPlay(UUID id, String key, long size) {
        return jdbc.sql("""
                UPDATE attachments SET play_key = :key, play_size = :size, play_state = 'done',
                                       original_until = CASE WHEN keep_original THEN NULL ELSE now() + make_interval(days => :days) END
                WHERE id = :id AND play_state = 'pending'
                """)
            .param("id", id).param("key", key).param("size", size).param("days", KEEP_ORIGINAL_DAYS)
            .update() == 1;
    }

    // ---- 原片到期换成压缩版（Originals，ADR-0045）----

    /** 压缩版做好以后，原片再留几天：压坏了、有人要原片还来得及 */
    static final int KEEP_ORIGINAL_DAYS = 7;

    /** 原片到期了的一个附件 */
    record DueOriginal(UUID id, UUID messageId, long size, String playKey, long playSize) {
    }

    List<DueOriginal> originalsDue(int limit) {
        return jdbc.sql("""
                SELECT id, message_id, size_bytes, play_key, play_size FROM attachments
                WHERE original_until < now() AND message_id IS NOT NULL AND play_state = 'done' AND play_key IS NOT NULL
                ORDER BY original_until LIMIT :limit
                """)
            .param("limit", limit)
            .query((rs, i) -> new DueOriginal(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getLong(3),
                rs.getString(4), rs.getLong(5)))
            .list();
    }

    /** 这个的原片不删了 */
    void keepOriginal(UUID id) {
        jdbc.sql("UPDATE attachments SET keep_original = true, original_until = NULL WHERE id = :id").param("id", id).update();
    }

    /**
     * 原片换成压缩版：文件、大小、类型、名字的后缀都跟着换，图片的宽高按比例缩（最长边 2560）。
     * 返回要从硬盘上删的原片；已经不用换了是空的
     */
    List<String> dropOriginal(UUID id) {
        return jdbc.sql("""
                WITH old AS (
                    SELECT id, object_key, mime_type LIKE 'image/%' AS image,
                           least(1.0, :side / greatest(width, height, 1)::numeric) AS ratio
                    FROM attachments
                    WHERE id = :id AND original_until < now() AND play_state = 'done' AND play_key IS NOT NULL
                    FOR UPDATE
                )
                UPDATE attachments a
                SET object_key = a.play_key, size_bytes = a.play_size, compressed = true, original_until = NULL,
                    play_key = NULL, play_size = NULL, play_state = 'skipped',
                    mime_type = CASE WHEN old.image THEN 'image/jpeg' ELSE 'video/mp4' END,
                    file_name = CASE WHEN a.file_name ~* CASE WHEN old.image THEN '[.]jpe?g$' ELSE '[.]mp4$' END THEN a.file_name
                                     ELSE left(regexp_replace(a.file_name, '[.][^.]*$', ''), 250)
                                          || CASE WHEN old.image THEN '.jpg' ELSE '.mp4' END END,
                    width = CASE WHEN old.image THEN round(a.width * old.ratio)::int ELSE a.width END,
                    height = CASE WHEN old.image THEN round(a.height * old.ratio)::int ELSE a.height END
                FROM old WHERE a.id = old.id
                RETURNING old.object_key
                """)
            .param("id", id).param("side", ImageViews.LONG_SIDE).query(String.class).list();
    }

    /** 转发出去的：要不要留原片、留到什么时候、是不是已经换过了，都跟着原来那个 */
    void inheritOriginal(UUID from, UUID to) {
        jdbc.sql("""
                UPDATE attachments t
                SET keep_original = s.keep_original, original_until = s.original_until, compressed = s.compressed
                FROM attachments s WHERE s.id = :from AND t.id = :to
                """)
            .param("from", from).param("to", to).update();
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
                       a.video_ms, a.round, a.created_at, a.version, a.edited_by, a.edited_at, a.compressed,
                       a.original_until, m.seq, m.sender_id, m.created_at AS sent_at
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
            rs.getObject("created_at", OffsetDateTime.class).toInstant(),
            rs.getInt("version"),
            rs.getObject("edited_by", UUID.class),
            instant(rs.getObject("edited_at", OffsetDateTime.class)),
            rs.getBoolean("compressed"),
            instant(rs.getObject("original_until", OffsetDateTime.class)));
    }

    private static Instant instant(OffsetDateTime at) {
        return at == null ? null : at.toInstant();
    }
}
