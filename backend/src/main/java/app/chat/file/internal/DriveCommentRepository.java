package app.chat.file.internal;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 文件评论（drive_comments）和网盘收藏（drive_stars），ADR-0029。 */
@Repository
class DriveCommentRepository {

    /** 一条评论：parentId 不为空是回复；page 是对着第几页；version 是写的时候是第几版 */
    record CommentRow(UUID id, UUID itemId, UUID parentId, UUID authorId, String body, List<UUID> mentions,
                      Integer page, Integer version, Instant resolvedAt, UUID resolvedBy, Instant createdAt) {
    }

    private static final String COLUMNS = """
        id, item_id, parent_id, author_id, body, mentions, page, version, resolved_at, resolved_by, created_at""";

    private final JdbcClient jdbc;

    DriveCommentRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 这个文件的评论和回复，按时间先后，最多 1000 条 */
    List<CommentRow> list(UUID itemId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM drive_comments WHERE item_id = :item ORDER BY created_at, id LIMIT 1000")
            .param("item", itemId).query(DriveCommentRepository::row).list();
    }

    Optional<CommentRow> find(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM drive_comments WHERE id = :id").param("id", id)
            .query(DriveCommentRepository::row).optional();
    }

    void insert(CommentRow c) {
        jdbc.sql("""
                INSERT INTO drive_comments (id, item_id, parent_id, author_id, body, mentions, page, version, created_at)
                VALUES (:id, :item, :parent, :author, :body, CAST(:mentions AS uuid[]), :page, :version, now())
                """)
            .param("id", c.id()).param("item", c.itemId()).param("parent", c.parentId()).param("author", c.authorId())
            .param("body", c.body()).param("mentions", "{" + String.join(",", c.mentions().stream().map(UUID::toString).toList()) + "}")
            .param("page", c.page()).param("version", c.version())
            .update();
    }

    void resolve(UUID id, UUID by, boolean resolved) {
        jdbc.sql("""
                UPDATE drive_comments SET resolved_at = CASE WHEN :on THEN now() END, resolved_by = CASE WHEN :on THEN :by END
                WHERE id = :id
                """)
            .param("id", id).param("by", by).param("on", resolved).update();
    }

    void delete(UUID id) {
        jdbc.sql("DELETE FROM drive_comments WHERE id = :id").param("id", id).update();
    }

    /** 这几个文件各有几条没解决的评论（只算最上面那一条，不算回复） */
    Map<UUID, Integer> openCounts(Collection<UUID> itemIds) {
        var result = new HashMap<UUID, Integer>();
        if (!itemIds.isEmpty()) {
            jdbc.sql("""
                    SELECT item_id, count(*) AS n FROM drive_comments
                    WHERE item_id IN (:ids) AND parent_id IS NULL AND resolved_at IS NULL GROUP BY item_id
                    """)
                .param("ids", itemIds)
                .query((rs, i) -> Map.entry(rs.getObject("item_id", UUID.class), rs.getInt("n")))
                .list().forEach(e -> result.put(e.getKey(), e.getValue()));
        }
        return result;
    }

    // ---- 收藏 ----

    Set<UUID> starredAmong(UUID userId, Collection<UUID> itemIds) {
        if (itemIds.isEmpty()) {
            return Set.of();
        }
        return new HashSet<>(jdbc.sql("SELECT item_id FROM drive_stars WHERE user_id = :user AND item_id IN (:ids)")
            .param("user", userId).param("ids", itemIds).query(UUID.class).list());
    }

    void star(UUID userId, UUID itemId, boolean on) {
        if (on) {
            jdbc.sql("INSERT INTO drive_stars (user_id, item_id) VALUES (:user, :item) ON CONFLICT DO NOTHING")
                .param("user", userId).param("item", itemId).update();
        } else {
            jdbc.sql("DELETE FROM drive_stars WHERE user_id = :user AND item_id = :item")
                .param("user", userId).param("item", itemId).update();
        }
    }

    /** 我收藏的，新收藏的在前 */
    List<UUID> starred(UUID userId, int limit) {
        return jdbc.sql("SELECT item_id FROM drive_stars WHERE user_id = :user ORDER BY created_at DESC LIMIT :limit")
            .param("user", userId).param("limit", limit).query(UUID.class).list();
    }

    private static CommentRow row(ResultSet rs, int n) throws SQLException {
        var resolved = rs.getObject("resolved_at", OffsetDateTime.class);
        return new CommentRow(rs.getObject("id", UUID.class), rs.getObject("item_id", UUID.class),
            rs.getObject("parent_id", UUID.class), rs.getObject("author_id", UUID.class), rs.getString("body"),
            uuids(rs.getArray("mentions")), (Integer) rs.getObject("page"), (Integer) rs.getObject("version"),
            resolved == null ? null : resolved.toInstant(), rs.getObject("resolved_by", UUID.class),
            rs.getObject("created_at", OffsetDateTime.class).toInstant());
    }

    private static List<UUID> uuids(Array array) throws SQLException {
        if (array == null) {
            return List.of();
        }
        var result = new ArrayList<UUID>();
        for (var o : (Object[]) array.getArray()) {
            result.add(o instanceof UUID u ? u : UUID.fromString(o.toString()));
        }
        return result;
    }
}
