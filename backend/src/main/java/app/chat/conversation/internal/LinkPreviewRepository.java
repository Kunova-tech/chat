package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.LinkPreview;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 链接预览的缓存（link_previews）和消息上带哪个网址的卡片（messages.link_preview、preview_url），V64 */
@Repository
class LinkPreviewRepository {

    /** 缓存里的一个网址：ok 为 false 是抓过但拿不到 */
    record Cached(String url, boolean ok, LinkPreview preview, Instant fetchedAt) {
    }

    record StoredImage(byte[] bytes, String type) {
    }

    record MessageRef(UUID id, UUID conversationId) {
    }

    private static final String COLUMNS = """
        p.url, p.ok, p.title, p.description, p.site_name, p.image_id, p.image_width, p.image_height, p.fetched_at
        """;

    private final JdbcClient jdbc;

    LinkPreviewRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Optional<Cached> find(String url) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM link_previews p WHERE p.url = :url").param("url", url)
            .query((rs, n) -> new Cached(rs.getString("url"), rs.getBoolean("ok"), preview(rs), instant(rs)))
            .optional();
    }

    /**
     * 抓完存下（再抓一次就覆盖）。fetched 为 null 表示拿不到：以前拿到过的留着原来的卡片（网站暂时打不开，
     * 旧消息的卡片不要跟着没了），只记下这次抓的时间
     */
    void save(String url, LinkPreviewFetcher.Fetched fetched) {
        if (fetched == null && jdbc.sql("UPDATE link_previews SET fetched_at = now() WHERE url = :url AND ok")
            .param("url", url).update() > 0) {
            return;
        }
        var image = fetched == null ? null : fetched.image();
        jdbc.sql("""
                INSERT INTO link_previews (url, ok, title, description, site_name, image_id, image, image_type,
                                           image_width, image_height, fetched_at)
                VALUES (:url, :ok, :title, :description, :site, :imageId, :image, :imageType, :w, :h, now())
                ON CONFLICT (url) DO UPDATE SET ok = EXCLUDED.ok, title = EXCLUDED.title,
                    description = EXCLUDED.description, site_name = EXCLUDED.site_name, image_id = EXCLUDED.image_id,
                    image = EXCLUDED.image, image_type = EXCLUDED.image_type, image_width = EXCLUDED.image_width,
                    image_height = EXCLUDED.image_height, fetched_at = now()
                """)
            .param("url", url).param("ok", fetched != null)
            .param("title", fetched == null ? null : fetched.title())
            .param("description", fetched == null ? null : fetched.description())
            .param("site", fetched == null ? null : fetched.siteName())
            .param("imageId", image == null ? null : UUID.randomUUID())
            .param("image", image == null ? null : image.bytes())
            .param("imageType", image == null ? null : image.type())
            .param("w", image == null ? null : image.width())
            .param("h", image == null ? null : image.height())
            .update();
    }

    Optional<StoredImage> image(UUID imageId) {
        return jdbc.sql("SELECT image, image_type FROM link_previews WHERE image_id = :id AND image IS NOT NULL")
            .param("id", imageId)
            .query((rs, n) -> new StoredImage(rs.getBytes(1), rs.getString(2))).optional();
    }

    /** 这些网址里抓到过标题的：网址 → 标题 */
    Map<String, String> titles(Collection<String> urls) {
        var result = new HashMap<String, String>();
        if (!urls.isEmpty()) {
            jdbc.sql("SELECT url, title FROM link_previews WHERE url IN (:urls) AND ok AND title IS NOT NULL")
                .param("urls", urls).query(rs -> {
                    result.put(rs.getString(1), rs.getString(2));
                });
        }
        return result;
    }

    // ---- 消息上的卡片 ----

    void setForMessage(UUID messageId, boolean wanted, String url) {
        jdbc.sql("UPDATE messages SET link_preview = :wanted, preview_url = :url WHERE id = :id")
            .param("id", messageId).param("wanted", wanted).param("url", url).update();
    }

    /** 发的人要不要卡片（点了 × 就是 false） */
    boolean wanted(UUID messageId) {
        return jdbc.sql("SELECT link_preview FROM messages WHERE id = :id").param("id", messageId)
            .query(Boolean.class).optional().orElse(true);
    }

    String urlOf(UUID messageId) {
        return jdbc.sql("SELECT preview_url FROM messages WHERE id = :id").param("id", messageId)
            .query(String.class).optional().orElse(null);
    }

    /** 转发：照抄原消息的卡片 */
    void copy(UUID fromId, UUID toId) {
        jdbc.sql("""
                UPDATE messages m SET link_preview = s.link_preview, preview_url = s.preview_url
                FROM messages s WHERE s.id = :from AND m.id = :to
                """)
            .param("from", fromId).param("to", toId).update();
    }

    /** 最近带这个网址、没撤回的消息（抓完后要通知它们的会话） */
    List<MessageRef> recentWith(String url, Instant since) {
        return jdbc.sql("""
                SELECT id, conversation_id FROM messages
                WHERE preview_url = :url AND link_preview AND created_at > :since AND deleted_at IS NULL
                ORDER BY created_at LIMIT 200
                """)
            .param("url", url).param("since", OffsetDateTime.ofInstant(since, java.time.ZoneOffset.UTC))
            .query((rs, n) -> new MessageRef(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class))).list();
    }

    /** 这些消息里有卡片的（拿到了预览、没撤回） */
    Map<UUID, LinkPreview> forMessages(Collection<UUID> messageIds) {
        var result = new HashMap<UUID, LinkPreview>();
        if (messageIds.isEmpty()) {
            return result;
        }
        jdbc.sql("SELECT m.id AS message_id, " + COLUMNS + """
                FROM messages m JOIN link_previews p ON p.url = m.preview_url
                WHERE m.id IN (:ids) AND m.link_preview AND m.deleted_at IS NULL AND p.ok
                """)
            .param("ids", messageIds)
            .query(rs -> {
                result.put(rs.getObject("message_id", UUID.class), preview(rs));
            });
        return result;
    }

    private static LinkPreview preview(ResultSet rs) throws SQLException {
        if (!rs.getBoolean("ok")) {
            return null;
        }
        var imageId = rs.getObject("image_id", UUID.class);
        var image = imageId == null ? null : new LinkPreview.Image("/api/link-previews/images/" + imageId,
            rs.getInt("image_width"), rs.getInt("image_height"));
        return new LinkPreview(rs.getString("url"), rs.getString("title"), rs.getString("description"),
            rs.getString("site_name"), image);
    }

    private static Instant instant(ResultSet rs) throws SQLException {
        var value = rs.getObject("fetched_at", OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
