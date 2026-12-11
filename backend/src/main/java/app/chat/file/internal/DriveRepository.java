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

/**
 * 个人网盘的表（ADR-0027）：drive_items、drive_shares、drive_quotas。
 * 「谁能看到」要知道一个人在哪个部门、哪些团队，这里直接读 users.department_id 和 team_members（只读）。
 */
@Repository
class DriveRepository {

    record ItemRow(UUID id, UUID ownerId, UUID parentId, boolean folder, String name, String objectKey, String thumbKey,
                   String mimeType, long size, Integer width, Integer height, UUID createdBy, UUID updatedBy,
                   Instant createdAt, Instant updatedAt, Instant deletedAt) {

        boolean image() {
            return mimeType != null && mimeType.startsWith("image/");
        }

        boolean video() {
            return mimeType != null && mimeType.startsWith("video/");
        }
    }

    /** 列表里的一项：文件夹多带里面有几项 */
    record Listed(ItemRow item, int childCount) {
    }

    /** 一个人对一项的权限：owner 是这棵树的主人；role 是分享给他的最高权限（0 没有，1 查看，2 编辑）；hidden 是它或上面的文件夹在回收站里 */
    record Access(UUID ownerId, int role, boolean hidden) {
    }

    record ShareRow(UUID itemId, String type, UUID principalId, String role, UUID sharedBy, Instant createdAt) {
    }

    /** 回收站里的一项：原来在哪个文件夹（文件夹已经不在了是 null）、里面一共多少字节 */
    record Trashed(ItemRow item, UUID originalParentId, long bytes, int descendants) {
    }

    /** 分享给我的一项：我的权限、谁分享的、什么时候 */
    record SharedToMe(ItemRow item, String role, UUID sharedBy, Instant sharedAt, int childCount) {
    }

    record Named(UUID id, String name) {
    }

    private static final String COLUMNS = """
        i.id, i.owner_id, i.parent_id, i.folder, i.name, i.object_key, i.thumb_key, i.mime_type, i.size, i.width,
        i.height, i.created_by, i.updated_by, i.created_at, i.updated_at, i.deleted_at""";

    /** 分享对象里有没有这个人：他自己、他的部门、他在的团队 */
    static final String MATCHES_USER = """
        ((s.principal_type = 'user' AND s.principal_id = :user)
         OR (s.principal_type = 'department'
             AND s.principal_id = (SELECT department_id FROM users WHERE id = :user))
         OR (s.principal_type = 'team'
             AND s.principal_id IN (SELECT team_id FROM team_members WHERE user_id = :user)))""";

    private static final String CHILD_COUNT = """
        (SELECT count(*) FROM drive_items c WHERE c.parent_id = i.id AND c.deleted_at IS NULL)""";

    private final JdbcClient jdbc;

    DriveRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Optional<ItemRow> find(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM drive_items i WHERE i.id = :id")
            .param("id", id).query(DriveRepository::item).optional();
    }

    /** 这个人对这一项的权限（沿着上面的文件夹一直找分享）；没有这一项是 empty */
    Optional<Access> access(UUID itemId, UUID userId) {
        return jdbc.sql("""
                WITH RECURSIVE chain AS (
                    SELECT id, parent_id, owner_id, deleted_at, 0 AS depth FROM drive_items WHERE id = :item
                    UNION ALL
                    SELECT p.id, p.parent_id, p.owner_id, p.deleted_at, c.depth + 1
                    FROM drive_items p JOIN chain c ON p.id = c.parent_id
                )
                SELECT (SELECT owner_id FROM chain WHERE depth = 0) AS owner_id,
                       coalesce((SELECT max(CASE s.role WHEN 'editor' THEN 2 ELSE 1 END)
                                 FROM drive_shares s JOIN chain c ON c.id = s.item_id
                                 WHERE %s), 0) AS role,
                       coalesce((SELECT bool_or(deleted_at IS NOT NULL) FROM chain), false) AS hidden
                WHERE EXISTS (SELECT 1 FROM chain)
                """.formatted(MATCHES_USER))
            .param("item", itemId).param("user", userId)
            .query((rs, i) -> new Access(rs.getObject("owner_id", UUID.class), rs.getInt("role"),
                rs.getBoolean("hidden")))
            .optional();
    }

    /** 一个文件夹里的东西（parentId 为 null 是这个人的最上层），文件夹在前，再按名字 */
    List<Listed> children(UUID ownerId, UUID parentId) {
        var where = parentId == null ? "i.owner_id = :owner AND i.parent_id IS NULL" : "i.parent_id = :parent";
        var sql = jdbc.sql("SELECT " + COLUMNS + ", " + CHILD_COUNT + " AS child_count FROM drive_items i WHERE "
            + where + " AND i.deleted_at IS NULL ORDER BY i.folder DESC, lower(i.name), i.id LIMIT 2000");
        sql = parentId == null ? sql.param("owner", ownerId) : sql.param("parent", parentId);
        return sql.query((rs, n) -> new Listed(item(rs, n), rs.getInt("child_count"))).list();
    }

    /** 从最上层到这一项（含这一项）的每一层：id 和名字 */
    List<Named> path(UUID itemId) {
        return jdbc.sql("""
                WITH RECURSIVE chain AS (
                    SELECT id, parent_id, name, 0 AS depth FROM drive_items WHERE id = :item
                    UNION ALL
                    SELECT p.id, p.parent_id, p.name, c.depth + 1 FROM drive_items p JOIN chain c ON p.id = c.parent_id
                )
                SELECT id, name FROM chain ORDER BY depth DESC
                """)
            .param("item", itemId).query((rs, i) -> new Named(rs.getObject("id", UUID.class), rs.getString("name")))
            .list();
    }

    /** candidate 是不是 ancestor 自己或者在它里面（移动文件夹时不能移进自己里面） */
    boolean isWithin(UUID candidate, UUID ancestor) {
        return path(candidate).stream().anyMatch(n -> n.id().equals(ancestor));
    }

    boolean nameTaken(UUID ownerId, UUID parentId, String name, UUID except) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM drive_items
                               WHERE owner_id = :owner AND parent_id IS NOT DISTINCT FROM :parent
                                 AND lower(name) = lower(:name) AND deleted_at IS NULL
                                 AND id IS DISTINCT FROM :except)
                """)
            .param("owner", ownerId).param("parent", parentId).param("name", name).param("except", except)
            .query(Boolean.class).single();
    }

    /** 这个文件夹里叫这个名字的子文件夹（不在回收站里的） */
    Optional<ItemRow> childFolder(UUID ownerId, UUID parentId, String name) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM drive_items i
                WHERE i.owner_id = :owner AND i.parent_id IS NOT DISTINCT FROM :parent AND i.folder
                  AND lower(i.name) = lower(:name) AND i.deleted_at IS NULL
                """)
            .param("owner", ownerId).param("parent", parentId).param("name", name)
            .query(DriveRepository::item).optional();
    }

    void insert(ItemRow row) {
        jdbc.sql("""
                INSERT INTO drive_items (id, owner_id, parent_id, folder, name, object_key, thumb_key, mime_type, size,
                                         width, height, created_by, updated_by, created_at, updated_at)
                VALUES (:id, :owner, :parent, :folder, :name, :key, :thumb, :mime, :size, :width, :height, :by, :by,
                        :at, :at)
                """)
            .param("id", row.id()).param("owner", row.ownerId()).param("parent", row.parentId())
            .param("folder", row.folder()).param("name", row.name()).param("key", row.objectKey())
            .param("thumb", row.thumbKey()).param("mime", row.mimeType()).param("size", row.size())
            .param("width", row.width()).param("height", row.height()).param("by", row.createdBy())
            .param("at", OffsetDateTime.ofInstant(row.createdAt(), java.time.ZoneOffset.UTC))
            .update();
    }

    void rename(UUID id, String name, UUID by) {
        jdbc.sql("UPDATE drive_items SET name = :name, updated_by = :by, updated_at = now() WHERE id = :id")
            .param("id", id).param("name", name).param("by", by).update();
    }

    void move(UUID id, UUID parentId, String name, UUID by) {
        jdbc.sql("""
                UPDATE drive_items SET parent_id = :parent, name = :name, updated_by = :by, updated_at = now()
                WHERE id = :id
                """)
            .param("id", id).param("parent", parentId).param("name", name).param("by", by).update();
    }

    void moveToTrash(UUID id) {
        jdbc.sql("UPDATE drive_items SET deleted_at = now() WHERE id = :id AND deleted_at IS NULL")
            .param("id", id).update();
    }

    /** 从回收站拿回来：放回 parentId（原来的文件夹不在了就是最上层），名字被占了用 name */
    void restore(UUID id, UUID parentId, String name) {
        jdbc.sql("UPDATE drive_items SET deleted_at = NULL, parent_id = :parent, name = :name WHERE id = :id")
            .param("id", id).param("parent", parentId).param("name", name).update();
    }

    /** 这个人回收站里的（只列删掉的那一项，里面的跟着它），新删的在前 */
    List<Trashed> trash(UUID ownerId) {
        return jdbc.sql("SELECT " + COLUMNS + """
                , (SELECT p.id FROM drive_items p WHERE p.id = i.parent_id AND p.deleted_at IS NULL) AS live_parent,
                  (WITH RECURSIVE t AS (SELECT id, size FROM drive_items WHERE id = i.id
                                        UNION ALL
                                        SELECT c.id, c.size FROM drive_items c JOIN t ON c.parent_id = t.id)
                   SELECT coalesce(sum(size), 0) FROM t) AS bytes,
                  (WITH RECURSIVE t AS (SELECT id FROM drive_items WHERE id = i.id
                                        UNION ALL
                                        SELECT c.id FROM drive_items c JOIN t ON c.parent_id = t.id)
                   SELECT count(*) - 1 FROM t) AS descendants
                FROM drive_items i
                WHERE i.owner_id = :owner AND i.deleted_at IS NOT NULL
                ORDER BY i.deleted_at DESC, i.id
                LIMIT 1000
                """)
            .param("owner", ownerId)
            .query((rs, n) -> new Trashed(item(rs, n), rs.getObject("live_parent", UUID.class), rs.getLong("bytes"),
                rs.getInt("descendants")))
            .list();
    }

    /** 这一项和里面所有东西在存储里的 key（永久删除前记下，事务提交后删） */
    List<String> keysUnder(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("""
                WITH RECURSIVE t AS (SELECT id, object_key, thumb_key FROM drive_items WHERE id IN (:ids)
                                     UNION ALL
                                     SELECT c.id, c.object_key, c.thumb_key FROM drive_items c JOIN t ON c.parent_id = t.id)
                SELECT k FROM (SELECT object_key AS k FROM t UNION ALL SELECT thumb_key FROM t) keys WHERE k IS NOT NULL
                """)
            .param("ids", ids).query(String.class).list();
    }

    void delete(Collection<UUID> ids) {
        if (!ids.isEmpty()) {
            jdbc.sql("DELETE FROM drive_items WHERE id IN (:ids)").param("ids", ids).update();
        }
    }

    List<UUID> trashedIds(UUID ownerId) {
        return jdbc.sql("SELECT id FROM drive_items WHERE owner_id = :owner AND deleted_at IS NOT NULL")
            .param("owner", ownerId).query(UUID.class).list();
    }

    /** 在回收站里放过了 cutoff 的（到期了要永久删除），一次最多 limit 个 */
    List<UUID> expired(Instant cutoff, int limit) {
        return jdbc.sql("SELECT id FROM drive_items WHERE deleted_at < :cutoff ORDER BY deleted_at LIMIT :limit")
            .param("cutoff", OffsetDateTime.ofInstant(cutoff, java.time.ZoneOffset.UTC)).param("limit", limit)
            .query(UUID.class).list();
    }

    /** 这个人一共用了多少（回收站里的也算），其中回收站占多少 */
    long[] usage(UUID ownerId) {
        return jdbc.sql("""
                WITH RECURSIVE bin AS (
                    SELECT id, size FROM drive_items WHERE owner_id = :owner AND deleted_at IS NOT NULL
                    UNION
                    SELECT c.id, c.size FROM drive_items c JOIN bin ON c.parent_id = bin.id
                )
                SELECT (SELECT coalesce(sum(size), 0) FROM drive_items WHERE owner_id = :owner) AS used,
                       (SELECT coalesce(sum(size), 0) FROM bin) AS trash
                """)
            .param("owner", ownerId).query((rs, i) -> new long[] {rs.getLong("used"), rs.getLong("trash")}).single();
    }

    Optional<Long> quota(UUID userId) {
        return jdbc.sql("SELECT bytes FROM drive_quotas WHERE user_id = :user").param("user", userId)
            .query(Long.class).optional();
    }

    void setQuota(UUID userId, Long bytes) {
        if (bytes == null) {
            jdbc.sql("DELETE FROM drive_quotas WHERE user_id = :user").param("user", userId).update();
            return;
        }
        jdbc.sql("""
                INSERT INTO drive_quotas (user_id, bytes) VALUES (:user, :bytes)
                ON CONFLICT (user_id) DO UPDATE SET bytes = excluded.bytes
                """)
            .param("user", userId).param("bytes", bytes).update();
    }

    // ---- 分享 ----

    List<ShareRow> shares(Collection<UUID> itemIds) {
        if (itemIds.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("""
                SELECT item_id, principal_type, principal_id, role, shared_by, created_at FROM drive_shares
                WHERE item_id IN (:ids) ORDER BY created_at, principal_type, principal_id
                """)
            .param("ids", itemIds)
            .query((rs, i) -> new ShareRow(rs.getObject("item_id", UUID.class), rs.getString("principal_type"),
                rs.getObject("principal_id", UUID.class), rs.getString("role"), rs.getObject("shared_by", UUID.class),
                rs.getObject("created_at", OffsetDateTime.class).toInstant()))
            .list();
    }

    /** 换成这些分享。原来就有的保留分享时间，只改权限 */
    void replaceShares(UUID itemId, List<ShareRow> entries, UUID by) {
        var keep = new ArrayList<String>();
        for (var e : entries) {
            keep.add(e.type() + ":" + e.principalId());
            jdbc.sql("""
                    INSERT INTO drive_shares (item_id, principal_type, principal_id, role, shared_by)
                    VALUES (:item, :type, :principal, :role, :by)
                    ON CONFLICT (item_id, principal_type, principal_id) DO UPDATE SET role = excluded.role
                    """)
                .param("item", itemId).param("type", e.type()).param("principal", e.principalId())
                .param("role", e.role()).param("by", by).update();
        }
        var sql = keep.isEmpty()
            ? jdbc.sql("DELETE FROM drive_shares WHERE item_id = :item")
            : jdbc.sql("DELETE FROM drive_shares WHERE item_id = :item AND principal_type || ':' || principal_id NOT IN (:keep)")
                .param("keep", keep);
        sql.param("item", itemId).update();
    }

    /** 直接分享给这个人（或他的部门、团队）的，不是他自己的，最多 500 个；在回收站里的由调用方再筛 */
    List<SharedToMe> sharedTo(UUID userId) {
        return jdbc.sql("SELECT " + COLUMNS + ", " + CHILD_COUNT + """
                 AS child_count, x.role, x.shared_by, x.created_at AS shared_at
                FROM (SELECT DISTINCT ON (s.item_id) s.item_id, s.role, s.shared_by, s.created_at
                      FROM drive_shares s
                      WHERE %s
                      ORDER BY s.item_id, (s.role = 'editor') DESC, s.created_at) x
                JOIN drive_items i ON i.id = x.item_id
                WHERE i.owner_id <> :user AND i.deleted_at IS NULL
                ORDER BY x.created_at DESC, i.id
                LIMIT 500
                """.formatted(MATCHES_USER))
            .param("user", userId)
            .query((rs, n) -> new SharedToMe(item(rs, n), rs.getString("role"), rs.getObject("shared_by", UUID.class),
                rs.getObject("shared_at", OffsetDateTime.class).toInstant(), rs.getInt("child_count")))
            .list();
    }

    /** 这家公司（和 viewer 同一家）里名字包含 query 的部门 */
    List<Named> departments(UUID viewer, String query, int limit) {
        return jdbc.sql("""
                SELECT d.id, coalesce(d.name_zh, d.name_en) AS name, d.name_en FROM departments d
                WHERE d.company_id = (SELECT company_id FROM users WHERE id = :viewer)
                  AND (:q = '' OR d.name_zh ILIKE :like ESCAPE '!' OR d.name_en ILIKE :like ESCAPE '!')
                ORDER BY lower(coalesce(d.name_zh, d.name_en)) LIMIT :limit
                """)
            .param("viewer", viewer).param("q", query).param("like", "%" + like(query) + "%").param("limit", limit)
            .query((rs, i) -> new Named(rs.getObject("id", UUID.class), rs.getString("name")))
            .list();
    }

    /** viewer 在的团队里名字包含 query 的 */
    List<Named> teams(UUID viewer, String query, int limit) {
        return jdbc.sql("""
                SELECT t.id, t.name FROM teams t JOIN team_members m ON m.team_id = t.id AND m.user_id = :viewer
                WHERE (:q = '' OR t.name ILIKE :like ESCAPE '!')
                ORDER BY lower(t.name) LIMIT :limit
                """)
            .param("viewer", viewer).param("q", query).param("like", "%" + like(query) + "%").param("limit", limit)
            .query((rs, i) -> new Named(rs.getObject("id", UUID.class), rs.getString("name")))
            .list();
    }

    /** 部门 id → 名字（中文名，没有用英文名）、人数；只要和 viewer 同一家公司的 */
    Map<UUID, Named> departmentNames(UUID viewer, Collection<UUID> ids) {
        var result = new HashMap<UUID, Named>();
        if (!ids.isEmpty()) {
            jdbc.sql("""
                    SELECT id, coalesce(name_zh, name_en) AS name FROM departments
                    WHERE id IN (:ids) AND company_id = (SELECT company_id FROM users WHERE id = :viewer)
                    """)
                .param("ids", ids).param("viewer", viewer)
                .query((rs, i) -> new Named(rs.getObject("id", UUID.class), rs.getString("name")))
                .list().forEach(n -> result.put(n.id(), n));
        }
        return result;
    }

    /** 这个部门的在职员工 */
    List<UUID> departmentMembers(UUID departmentId) {
        return jdbc.sql("SELECT id FROM users WHERE department_id = :id AND status = 'active'")
            .param("id", departmentId).query(UUID.class).list();
    }

    boolean isTeamMember(UUID teamId, UUID userId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM team_members WHERE team_id = :team AND user_id = :user)")
            .param("team", teamId).param("user", userId).query(Boolean.class).single();
    }

    /** 这些人网盘里所有文件在存储里的 key（删公司前记下） */
    List<String> keysForOwners(Collection<UUID> ownerIds) {
        if (ownerIds.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("""
                SELECT k FROM (SELECT object_key AS k FROM drive_items WHERE owner_id IN (:ids)
                               UNION ALL SELECT thumb_key FROM drive_items WHERE owner_id IN (:ids)) keys
                WHERE k IS NOT NULL
                """)
            .param("ids", ownerIds).query(String.class).list();
    }

    private static String like(String query) {
        return query.replace("!", "!!").replace("%", "!%").replace("_", "!_");
    }

    private static ItemRow item(ResultSet rs, int n) throws SQLException {
        var deleted = rs.getObject("deleted_at", OffsetDateTime.class);
        return new ItemRow(rs.getObject("id", UUID.class), rs.getObject("owner_id", UUID.class),
            rs.getObject("parent_id", UUID.class), rs.getBoolean("folder"), rs.getString("name"),
            rs.getString("object_key"), rs.getString("thumb_key"), rs.getString("mime_type"), rs.getLong("size"),
            (Integer) rs.getObject("width"), (Integer) rs.getObject("height"), rs.getObject("created_by", UUID.class),
            rs.getObject("updated_by", UUID.class), rs.getObject("created_at", OffsetDateTime.class).toInstant(),
            rs.getObject("updated_at", OffsetDateTime.class).toInstant(), deleted == null ? null : deleted.toInstant());
    }
}
