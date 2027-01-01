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
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * 个人网盘的表（ADR-0027）：drive_items、drive_shares、drive_quotas。
 * 「谁能看到」要知道一个人在哪个部门、哪些团队，这里直接读 department_people（主部门和别的部门，V92）和 team_members（只读）。
 */
@Repository
class DriveRepository {

    record ItemRow(UUID id, UUID ownerId, UUID parentId, boolean folder, String name, String objectKey, String thumbKey,
                   String mimeType, long size, Integer width, Integer height, UUID createdBy, UUID updatedBy,
                   Instant createdAt, Instant updatedAt, Instant deletedAt, UUID channelId, String previewKey,
                   int version, String versionNote, UUID versionBy, Instant versionAt, Integer restoredFrom,
                   long versionsSize) {

        /** 新建的一项（第 1 版，没有旧版本） */
        static ItemRow created(UUID id, UUID ownerId, UUID parentId, boolean folder, String name, String objectKey,
                               String thumbKey, String mimeType, long size, Integer width, Integer height, UUID by,
                               UUID channelId) {
            var now = Instant.now();
            return new ItemRow(id, ownerId, parentId, folder, name, objectKey, thumbKey, mimeType, size, width, height,
                by, by, now, now, null, channelId, null, 1, null, folder ? null : by, folder ? null : now, null, 0);
        }

        /** 这一项在谁的空间里：个人网盘是主人，频道文件库是频道 */
        UUID space() {
            return ownerId != null ? ownerId : channelId;
        }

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

    /** 一个人对一项的权限：owner 是这棵树的主人（频道文件库为空，channelId 是频道）；role 是分享给他的最高权限（0 没有，1 查看，2 编辑）；hidden 是它或上面的文件夹在回收站里 */
    record Access(UUID ownerId, UUID channelId, int role, boolean hidden) {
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
        i.height, i.created_by, i.updated_by, i.created_at, i.updated_at, i.deleted_at, i.channel_id, i.preview_key,
        i.version, i.version_note, i.version_by, i.version_at, i.restored_from, i.versions_size""";

    /** 分享对象里有没有这个人：他自己、他在的部门（可以有几个）、他在的团队 */
    static final String MATCHES_USER = """
        ((s.principal_type = 'user' AND s.principal_id = :user)
         OR (s.principal_type = 'department'
             AND s.principal_id IN (SELECT department_id FROM department_people WHERE user_id = :user))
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

    /**
     * 一个空间（个人网盘或一个频道的文件库）里建、改名、移动、恢复一个一个来，事务结束自动放开。检查名字、
     * 检查上面有哪些文件夹要在拿到锁以后做：不然两个人同时把两个文件夹移进对方里面会绕成圈，同时传进一个新文件夹会撞名字
     */
    void lockSpace(UUID space) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))")
            .param("key", "drive_space:" + space).query((rs, n) -> 1).list();
    }

    /**
     * 算空间够不够、再记进去，一个一个来（key 是个人网盘的主人，或者频道所属的团队），事务结束自动放开。
     * 和 {@link #lockSpace}、锁文件一起用时要先拿这个，不然会互相等
     */
    void lockQuota(UUID key) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))")
            .param("key", "drive_quota:" + key).query((rs, n) -> 1).list();
    }

    /** 这个文件夹连同里面一共套了几层文件夹（自己算一层，回收站里的不算）；文件是 0 */
    int height(UUID itemId) {
        return jdbc.sql("""
                WITH RECURSIVE sub AS (
                    SELECT id, 1 AS depth FROM drive_items WHERE id = :item AND folder
                    UNION ALL
                    SELECT c.id, s.depth + 1 FROM drive_items c JOIN sub s ON c.parent_id = s.id
                    WHERE c.folder AND c.deleted_at IS NULL AND s.depth < 100
                )
                SELECT coalesce(max(depth), 0) FROM sub
                """)
            .param("item", itemId).query(Integer.class).single();
    }

    /** 这个人对这一项的权限（沿着上面的文件夹一直找分享）；没有这一项是 empty */
    Optional<Access> access(UUID itemId, UUID userId) {
        return jdbc.sql("""
                WITH RECURSIVE chain AS (
                    SELECT id, parent_id, owner_id, channel_id, deleted_at, 0 AS depth FROM drive_items WHERE id = :item
                    UNION ALL
                    SELECT p.id, p.parent_id, p.owner_id, p.channel_id, p.deleted_at, c.depth + 1
                    FROM drive_items p JOIN chain c ON p.id = c.parent_id
                    WHERE c.depth < 100
                )
                SELECT (SELECT owner_id FROM chain WHERE depth = 0) AS owner_id,
                       (SELECT channel_id FROM chain WHERE depth = 0) AS channel_id,
                       coalesce((SELECT max(CASE s.role WHEN 'editor' THEN 2 ELSE 1 END)
                                 FROM drive_shares s JOIN chain c ON c.id = s.item_id
                                 WHERE %s), 0) AS role,
                       coalesce((SELECT bool_or(deleted_at IS NOT NULL) FROM chain), false) AS hidden
                WHERE EXISTS (SELECT 1 FROM chain)
                """.formatted(MATCHES_USER))
            .param("item", itemId).param("user", userId)
            .query((rs, i) -> new Access(rs.getObject("owner_id", UUID.class), rs.getObject("channel_id", UUID.class),
                rs.getInt("role"),
                rs.getBoolean("hidden")))
            .optional();
    }

    /** 一个文件夹里的东西（parentId 为 null 是这个空间的最上层：个人的或频道的），文件夹在前，再按名字 */
    List<Listed> children(UUID space, UUID parentId) {
        var where = parentId == null ? "coalesce(i.owner_id, i.channel_id) = :owner AND i.parent_id IS NULL"
            : "i.parent_id = :parent";
        var sql = jdbc.sql("SELECT " + COLUMNS + ", " + CHILD_COUNT + " AS child_count FROM drive_items i WHERE "
            + where + " AND i.deleted_at IS NULL ORDER BY i.folder DESC, lower(i.name), i.id LIMIT 2000");
        sql = parentId == null ? sql.param("owner", space) : sql.param("parent", parentId);
        return sql.query((rs, n) -> new Listed(item(rs, n), rs.getInt("child_count"))).list();
    }

    /** 单独一项，像列表里那样带里面有几项 */
    Optional<Listed> listed(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + ", " + CHILD_COUNT + " AS child_count FROM drive_items i WHERE i.id = :id")
            .param("id", id).query((rs, n) -> new Listed(item(rs, n), rs.getInt("child_count"))).optional();
    }

    /** 从最上层到这一项（含这一项）的每一层：id 和名字。最多往上找 100 层（正常不超过 20 层）：数据万一绕成圈也停得下来 */
    List<Named> path(UUID itemId) {
        return jdbc.sql("""
                WITH RECURSIVE chain AS (
                    SELECT id, parent_id, name, 0 AS depth FROM drive_items WHERE id = :item
                    UNION ALL
                    SELECT p.id, p.parent_id, p.name, c.depth + 1 FROM drive_items p JOIN chain c ON p.id = c.parent_id
                    WHERE c.depth < 100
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

    boolean nameTaken(UUID space, UUID parentId, String name, UUID except) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM drive_items
                               WHERE coalesce(owner_id, channel_id) = :owner AND parent_id IS NOT DISTINCT FROM :parent
                                 AND lower(name) = lower(:name) AND deleted_at IS NULL
                                 AND id IS DISTINCT FROM :except)
                """)
            .param("owner", space).param("parent", parentId).param("name", name).param("except", except)
            .query(Boolean.class).single();
    }

    /** 这个文件夹里叫这个名字的子文件夹（不在回收站里的） */
    Optional<ItemRow> childFolder(UUID space, UUID parentId, String name) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM drive_items i
                WHERE coalesce(i.owner_id, i.channel_id) = :owner AND i.parent_id IS NOT DISTINCT FROM :parent AND i.folder
                  AND lower(i.name) = lower(:name) AND i.deleted_at IS NULL
                """)
            .param("owner", space).param("parent", parentId).param("name", name)
            .query(DriveRepository::item).optional();
    }

    void insert(ItemRow row) {
        jdbc.sql("""
                INSERT INTO drive_items (id, owner_id, channel_id, parent_id, folder, name, object_key, thumb_key, mime_type,
                                         size, width, height, created_by, updated_by, created_at, updated_at, version_by,
                                         version_at)
                VALUES (:id, :owner, :channel, :parent, :folder, :name, :key, :thumb, :mime, :size, :width, :height,
                        :by, :by, :at, :at, :vby, :vat)
                """)
            .param("id", row.id()).param("owner", row.ownerId()).param("channel", row.channelId()).param("parent", row.parentId())
            .param("folder", row.folder()).param("name", row.name()).param("key", row.objectKey())
            .param("thumb", row.thumbKey()).param("mime", row.mimeType()).param("size", row.size())
            .param("width", row.width()).param("height", row.height()).param("by", row.createdBy())
            .param("at", OffsetDateTime.ofInstant(row.createdAt(), java.time.ZoneOffset.UTC))
            .param("vby", row.versionBy())
            .param("vat", row.versionAt() == null ? null : OffsetDateTime.ofInstant(row.versionAt(), java.time.ZoneOffset.UTC))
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

    void moveToTrash(UUID id, UUID by) {
        jdbc.sql("UPDATE drive_items SET deleted_at = now(), deleted_by = :by WHERE id = :id AND deleted_at IS NULL")
            .param("id", id).param("by", by).update();
    }

    /** 从回收站拿回来：放回 parentId（原来的文件夹不在了就是最上层），名字被占了用 name */
    void restore(UUID id, UUID parentId, String name) {
        jdbc.sql("UPDATE drive_items SET deleted_at = NULL, parent_id = :parent, name = :name WHERE id = :id")
            .param("id", id).param("parent", parentId).param("name", name).update();
    }

    /** 这个人回收站里的：自己网盘里删掉的，和他在频道文件库里删掉的（只列删掉的那一项，里面的跟着它），新删的在前 */
    List<Trashed> trash(UUID ownerId) {
        return jdbc.sql("SELECT " + COLUMNS + """
                , (SELECT p.id FROM drive_items p WHERE p.id = i.parent_id AND p.deleted_at IS NULL) AS live_parent,
                  (WITH RECURSIVE t AS (SELECT id, size + versions_size AS size FROM drive_items WHERE id = i.id
                                        UNION ALL
                                        SELECT c.id, c.size + c.versions_size FROM drive_items c JOIN t ON c.parent_id = t.id)
                   SELECT coalesce(sum(size), 0) FROM t) AS bytes,
                  (WITH RECURSIVE t AS (SELECT id FROM drive_items WHERE id = i.id
                                        UNION ALL
                                        SELECT c.id FROM drive_items c JOIN t ON c.parent_id = t.id)
                   SELECT count(*) - 1 FROM t) AS descendants
                FROM drive_items i
                WHERE i.deleted_at IS NOT NULL
                  AND (i.owner_id = :owner OR (i.channel_id IS NOT NULL AND i.deleted_by = :owner))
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
                WITH RECURSIVE t AS (SELECT id, object_key, thumb_key, preview_key, play_key FROM drive_items WHERE id IN (:ids)
                                     UNION ALL
                                     SELECT c.id, c.object_key, c.thumb_key, c.preview_key, c.play_key
                                     FROM drive_items c JOIN t ON c.parent_id = t.id)
                SELECT k FROM (SELECT object_key AS k FROM t UNION ALL SELECT thumb_key FROM t
                               UNION ALL SELECT preview_key FROM t UNION ALL SELECT play_key FROM t
                               UNION ALL SELECT v.object_key FROM drive_versions v JOIN t ON v.item_id = t.id
                               UNION ALL SELECT v.thumb_key FROM drive_versions v JOIN t ON v.item_id = t.id
                               UNION ALL SELECT v.preview_key FROM drive_versions v JOIN t ON v.item_id = t.id) keys
                WHERE k IS NOT NULL
                """)
            .param("ids", ids).query(String.class).list();
    }

    void delete(Collection<UUID> ids) {
        if (!ids.isEmpty()) {
            jdbc.sql("DELETE FROM drive_items WHERE id IN (:ids)").param("ids", ids).update();
        }
    }

    List<UUID> trashedIds(UUID ownerId) {
        return jdbc.sql("""
                SELECT id FROM drive_items
                WHERE deleted_at IS NOT NULL AND (owner_id = :owner OR (channel_id IS NOT NULL AND deleted_by = :owner))
                """)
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
                    SELECT id, size + versions_size AS size FROM drive_items WHERE owner_id = :owner AND deleted_at IS NOT NULL
                    UNION
                    SELECT c.id, c.size + c.versions_size FROM drive_items c JOIN bin ON c.parent_id = bin.id
                )
                SELECT (SELECT coalesce(sum(size + versions_size), 0) FROM drive_items WHERE owner_id = :owner) AS used,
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
        return jdbc.sql("""
                SELECT u.id FROM department_people p JOIN users u ON u.id = p.user_id
                WHERE p.department_id = :id AND u.status = 'active'
                """)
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
                               UNION ALL SELECT thumb_key FROM drive_items WHERE owner_id IN (:ids)
                               UNION ALL SELECT preview_key FROM drive_items WHERE owner_id IN (:ids)
                               UNION ALL SELECT play_key FROM drive_items WHERE owner_id IN (:ids)
                               UNION ALL SELECT unnest(ARRAY[v.object_key, v.thumb_key, v.preview_key])
                               FROM drive_versions v JOIN drive_items i ON i.id = v.item_id
                               WHERE i.owner_id IN (:ids)) keys
                WHERE k IS NOT NULL
                """)
            .param("ids", ownerIds).query(String.class).list();
    }

    // ---- 视频的播放版（VideoPlays，V58）：只对现在这一版 ----

    AttachmentRepository.Play play(UUID id) {
        return jdbc.sql("SELECT play_key, play_size, play_state FROM drive_items WHERE id = :id")
            .param("id", id)
            .query((rs, i) -> new AttachmentRepository.Play(rs.getString(1), (Long) rs.getObject(2), rs.getString(3)))
            .optional().orElse(AttachmentRepository.Play.NONE);
    }

    void queuePlay(UUID id) {
        jdbc.sql("UPDATE drive_items SET play_state = 'pending' WHERE id = :id AND NOT folder").param("id", id).update();
    }

    /** 下一个要转的（在回收站里的不转） */
    Optional<AttachmentRepository.PendingPlay> nextPendingPlay() {
        return jdbc.sql("""
                SELECT id, object_key, size FROM drive_items
                WHERE play_state = 'pending' AND deleted_at IS NULL ORDER BY updated_at LIMIT 1
                """)
            .query((rs, i) -> new AttachmentRepository.PendingPlay(rs.getObject(1, UUID.class), rs.getString(2), rs.getLong(3)))
            .optional();
    }

    /** 转好了；转的时候传了新版本（内容换了）、被删了返回 false，调用方删掉播放版的文件 */
    boolean finishPlay(UUID id, String sourceKey, String key, long size) {
        return jdbc.sql("""
                UPDATE drive_items SET play_key = :key, play_size = :size, play_state = 'done'
                WHERE id = :id AND play_state = 'pending' AND object_key = :source
                """)
            .param("id", id).param("source", sourceKey).param("key", key).param("size", size)
            .update() == 1;
    }

    void endPlay(UUID id, String sourceKey, String state) {
        jdbc.sql("""
                UPDATE drive_items SET play_state = :state
                WHERE id = :id AND play_state = 'pending' AND object_key = :source
                """)
            .param("id", id).param("source", sourceKey).param("state", state)
            .update();
    }

    /** 从聊天存进来的：播放版跟着附件的（转好的已经复制了一份文件） */
    void setPlay(UUID id, AttachmentRepository.Play play) {
        jdbc.sql("UPDATE drive_items SET play_key = :key, play_size = :size, play_state = :state WHERE id = :id")
            .param("id", id).param("key", play.key()).param("size", play.size()).param("state", play.state())
            .update();
    }

    // ---- 频道文件库（ADR-0028） ----

    /** 这个团队所有频道文件库一共用了多少（回收站里的也算），其中回收站占多少 */
    long[] teamUsage(UUID teamId) {
        return jdbc.sql("""
                WITH RECURSIVE mine AS (
                    SELECT id, size + versions_size AS size, deleted_at FROM drive_items
                    WHERE channel_id IN (SELECT id FROM conversations WHERE team_id = :team)
                ), bin AS (
                    SELECT id, size FROM mine WHERE deleted_at IS NOT NULL
                    UNION
                    SELECT c.id, c.size + c.versions_size FROM drive_items c JOIN bin ON c.parent_id = bin.id
                )
                SELECT (SELECT coalesce(sum(size), 0) FROM mine) AS used, (SELECT coalesce(sum(size), 0) FROM bin) AS trash
                """)
            .param("team", teamId).query((rs, i) -> new long[] {rs.getLong("used"), rs.getLong("trash")}).single();
    }

    Optional<Long> teamQuota(UUID teamId) {
        return jdbc.sql("SELECT bytes FROM drive_team_quotas WHERE team_id = :team").param("team", teamId)
            .query(Long.class).optional();
    }

    void setTeamQuota(UUID teamId, Long bytes) {
        if (bytes == null) {
            jdbc.sql("DELETE FROM drive_team_quotas WHERE team_id = :team").param("team", teamId).update();
            return;
        }
        jdbc.sql("""
                INSERT INTO drive_team_quotas (team_id, bytes) VALUES (:team, :bytes)
                ON CONFLICT (team_id) DO UPDATE SET bytes = excluded.bytes
                """)
            .param("team", teamId).param("bytes", bytes).update();
    }

    /** 每个频道文件库最上层有几项（不在回收站里的） */
    Map<UUID, Integer> channelCounts(Collection<UUID> channelIds) {
        var result = new HashMap<UUID, Integer>();
        if (!channelIds.isEmpty()) {
            jdbc.sql("""
                    SELECT channel_id, count(*) AS n FROM drive_items
                    WHERE channel_id IN (:ids) AND parent_id IS NULL AND deleted_at IS NULL GROUP BY channel_id
                    """)
                .param("ids", channelIds)
                .query((rs, i) -> Map.entry(rs.getObject("channel_id", UUID.class), rs.getInt("n")))
                .list().forEach(e -> result.put(e.getKey(), e.getValue()));
        }
        return result;
    }

    /** 这个频道（或这个团队所有频道）文件库里所有文件在存储里的 key（删频道、删团队前记下） */
    List<String> keysForChannels(String where, UUID id) {
        return jdbc.sql("""
                SELECT k FROM (SELECT object_key AS k, channel_id FROM drive_items
                               UNION ALL SELECT thumb_key, channel_id FROM drive_items
                               UNION ALL SELECT preview_key, channel_id FROM drive_items
                               UNION ALL SELECT play_key, channel_id FROM drive_items
                               UNION ALL SELECT unnest(ARRAY[v.object_key, v.thumb_key, v.preview_key]), i.channel_id
                               FROM drive_versions v JOIN drive_items i ON i.id = v.item_id) keys
                WHERE k IS NOT NULL AND channel_id IN (%s)
                """.formatted(where))
            .param("id", id).query(String.class).list();
    }

    /** 这个团队和这个人是不是同一家公司的 */
    boolean teamInCompanyOf(UUID teamId, UUID userId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM teams t JOIN users u ON u.company_id = t.company_id
                               WHERE t.id = :team AND u.id = :user)
                """)
            .param("team", teamId).param("user", userId).query(Boolean.class).single();
    }

    Optional<UUID> deletedBy(UUID id) {
        return jdbc.sql("SELECT deleted_by FROM drive_items WHERE id = :id AND deleted_by IS NOT NULL")
            .param("id", id).query(UUID.class).optional();
    }

    /** 转好的 PDF 存上。source 是转的那份原文件：转的时候有人传了新版本，就不存（不对了） */
    boolean setPreview(UUID id, String source, String key) {
        return jdbc.sql("""
                UPDATE drive_items SET preview_key = :key
                WHERE id = :id AND preview_key IS NULL AND object_key = :source
                """)
            .param("id", id).param("source", source).param("key", key).update() == 1;
    }

    // ---- 最近打开 ----

    void opened(UUID userId, UUID itemId) {
        jdbc.sql("""
                INSERT INTO drive_opens (user_id, item_id) VALUES (:user, :item)
                ON CONFLICT (user_id, item_id) DO UPDATE SET opened_at = now()
                """)
            .param("user", userId).param("item", itemId).update();
    }

    record Opened(UUID itemId, Instant openedAt) {
    }

    /** 最近打开的（新的在前），多拿一些，看不到了的由调用方筛掉 */
    List<Opened> recentOpens(UUID userId, int limit) {
        return jdbc.sql("""
                SELECT item_id, opened_at FROM drive_opens WHERE user_id = :user ORDER BY opened_at DESC LIMIT :limit
                """)
            .param("user", userId).param("limit", limit)
            .query((rs, i) -> new Opened(rs.getObject("item_id", UUID.class),
                rs.getObject("opened_at", OffsetDateTime.class).toInstant()))
            .list();
    }

    /**
     * 按名字找我能打开的：我自己网盘里的、我在的频道文件库里的、分享给我的（连同分享的文件夹里面的）。
     * 从这些最上层往下走，回收站里的（连同里面的）不走；channelIds 是我在的频道
     */
    List<ItemRow> search(UUID userId, Collection<UUID> channelIds, String query, int limit) {
        return jdbc.sql("""
                WITH RECURSIVE tree AS (
                    SELECT id, 0 AS depth FROM drive_items
                    WHERE deleted_at IS NULL AND parent_id IS NULL
                      AND (owner_id = :user OR channel_id IN (:channels))
                    UNION
                    SELECT s.item_id, 0 FROM drive_shares s JOIN drive_items si ON si.id = s.item_id
                    WHERE si.deleted_at IS NULL AND si.owner_id <> :user AND %s
                    UNION
                    SELECT c.id, t.depth + 1 FROM drive_items c JOIN tree t ON c.parent_id = t.id
                    WHERE c.deleted_at IS NULL AND t.depth < 25
                )
                SELECT %s FROM drive_items i
                WHERE i.id IN (SELECT id FROM tree) AND i.name ILIKE :like ESCAPE '!'
                ORDER BY (lower(i.name) LIKE lower(:prefix) ESCAPE '!') DESC, i.updated_at DESC, i.id
                LIMIT :limit
                """.formatted(MATCHES_USER, COLUMNS))
            .param("user", userId)
            .param("channels", channelIds.isEmpty() ? List.of(new UUID(0, 0)) : channelIds)
            .param("like", "%" + like(query) + "%").param("prefix", like(query) + "%").param("limit", limit)
            .query(DriveRepository::item).list();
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
            rs.getObject("updated_at", OffsetDateTime.class).toInstant(), deleted == null ? null : deleted.toInstant(),
            rs.getObject("channel_id", UUID.class), rs.getString("preview_key"), rs.getInt("version"),
            rs.getString("version_note"), rs.getObject("version_by", UUID.class), instant(rs, "version_at"),
            (Integer) rs.getObject("restored_from"), rs.getLong("versions_size"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var at = rs.getObject(column, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }

    /** 这些会话里哪些是频道下面的话题 */
    Set<UUID> topicsAmong(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return Set.of();
        }
        return new java.util.HashSet<>(jdbc.sql("SELECT id FROM conversations WHERE id IN (:ids) AND parent_id IS NOT NULL")
            .param("ids", ids).query(UUID.class).list());
    }

    /** 是频道下面的话题（话题没有自己的文件库，用所属频道的） */
    boolean isTopic(UUID conversationId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM conversations WHERE id = :c AND parent_id IS NOT NULL)")
            .param("c", conversationId).query(Boolean.class).single();
    }

    // ---- 管理后台「团队」页（团队概况） ----

    /** 团队里一个频道的一个文件：给「最近的文件」用；parentName 是工作组所在的频道 */
    record TeamFileRow(UUID id, String name, String mimeType, long size, UUID channelId, String channelName,
                       String parentName, UUID createdBy, Instant createdAt) {
    }

    /** 团队频道文件库里的文件（不算文件夹和回收站里的）按类型分：kind → {个数, 字节} */
    Map<String, long[]> teamFileKinds(UUID teamId) {
        var result = new HashMap<String, long[]>();
        jdbc.sql("""
                SELECT CASE
                         WHEN i.mime_type LIKE 'video/%' THEN 'video'
                         WHEN i.mime_type LIKE 'image/%' THEN 'image'
                         WHEN i.mime_type = 'application/pdf' OR i.mime_type LIKE 'text/%'
                              OR i.mime_type LIKE 'application/msword%' OR i.mime_type LIKE 'application/vnd.ms-%'
                              OR i.mime_type LIKE 'application/vnd.openxmlformats-officedocument.%'
                              OR i.mime_type LIKE 'application/vnd.oasis.opendocument.%' THEN 'document'
                         ELSE 'other' END AS kind,
                       count(*) AS n, coalesce(sum(i.size), 0) AS bytes
                FROM drive_items i JOIN conversations c ON c.id = i.channel_id
                WHERE c.team_id = :team AND NOT i.folder AND i.deleted_at IS NULL
                GROUP BY 1
                """)
            .param("team", teamId)
            .query((rs, n) -> result.put(rs.getString("kind"), new long[] {rs.getLong("n"), rs.getLong("bytes")}))
            .list();
        return result;
    }

    /** 团队里 viewer 在的频道最近传的文件，新的在前 */
    List<TeamFileRow> recentTeamFiles(UUID teamId, UUID viewer, int limit) {
        return jdbc.sql("""
                SELECT i.id, i.name, i.mime_type, i.size, i.channel_id, c.name AS channel_name, p.name AS parent_name,
                       coalesce(i.created_by, i.owner_id) AS created_by, i.created_at
                FROM drive_items i
                JOIN conversations c ON c.id = i.channel_id
                JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = :viewer
                LEFT JOIN conversations p ON p.id = c.parent_id
                WHERE c.team_id = :team AND NOT i.folder AND i.deleted_at IS NULL
                ORDER BY i.created_at DESC
                LIMIT :limit
                """)
            .param("team", teamId).param("viewer", viewer).param("limit", limit)
            .query((rs, n) -> new TeamFileRow(rs.getObject("id", UUID.class), rs.getString("name"),
                rs.getString("mime_type"), rs.getLong("size"), rs.getObject("channel_id", UUID.class),
                rs.getString("channel_name"), rs.getString("parent_name"), rs.getObject("created_by", UUID.class),
                rs.getObject("created_at", OffsetDateTime.class).toInstant()))
            .list();
    }
}
