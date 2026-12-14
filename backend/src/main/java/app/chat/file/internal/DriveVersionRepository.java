package app.chat.file.internal;

import app.chat.file.internal.DriveRepository.ItemRow;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * 网盘的旧版本（drive_versions）、频道的更新提醒开关（drive_channel_settings）和管理员看的空间统计（ADR-0029）。
 */
@Repository
class DriveVersionRepository {

    /** 一个旧版本：createdBy、createdAt 是这一版是谁、什么时候传的；replacedAt 是被新版本换下来的时间 */
    record VersionRow(UUID id, UUID itemId, int number, String objectKey, String thumbKey, String previewKey,
                      String mimeType, long size, Integer width, Integer height, String note, Integer restoredFrom,
                      UUID createdBy, Instant createdAt, Instant replacedAt) {
    }

    /** 管理员「空间」页的一行：个人（type user）或团队（team）用了多少，quota 为空是默认值 */
    record UsageRow(String type, UUID id, String name, String detail, long used, Long quota, int channels) {
    }

    private static final String COLUMNS = """
        id, item_id, number, object_key, thumb_key, preview_key, mime_type, size, width, height, note, restored_from,
        created_by, created_at, replaced_at""";

    private final JdbcClient jdbc;

    DriveVersionRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 锁住这一项（传新版本、恢复旧版本时，免得两个人同时传，版本号撞上） */
    void lock(UUID itemId) {
        jdbc.sql("SELECT id FROM drive_items WHERE id = :id FOR UPDATE").param("id", itemId).query(UUID.class).optional();
    }

    /** 这个文件的旧版本，新的在前 */
    List<VersionRow> list(UUID itemId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM drive_versions WHERE item_id = :item ORDER BY number DESC")
            .param("item", itemId).query(DriveVersionRepository::row).list();
    }

    Optional<VersionRow> find(UUID itemId, UUID versionId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM drive_versions WHERE id = :id AND item_id = :item")
            .param("id", versionId).param("item", itemId).query(DriveVersionRepository::row).optional();
    }

    /** 现在这一版搬进旧版本（传了新版本时） */
    void archive(ItemRow row) {
        jdbc.sql("""
                INSERT INTO drive_versions (id, item_id, number, object_key, thumb_key, preview_key, mime_type, size, width,
                                            height, note, restored_from, created_by, created_at)
                VALUES (:id, :item, :number, :key, :thumb, :preview, :mime, :size, :width, :height, :note, :restored,
                        :by, :at)
                """)
            .param("id", UUID.randomUUID()).param("item", row.id()).param("number", row.version())
            .param("key", row.objectKey()).param("thumb", row.thumbKey()).param("preview", row.previewKey())
            .param("mime", row.mimeType()).param("size", row.size()).param("width", row.width())
            .param("height", row.height()).param("note", row.versionNote()).param("restored", row.restoredFrom())
            .param("by", row.versionBy())
            .param("at", (row.versionAt() == null ? row.createdAt() : row.versionAt()).atOffset(ZoneOffset.UTC))
            .update();
    }

    /** 换上新的一版：内容、第几版、说明、谁、恢复自哪一版；旧版本多了 archivedBytes */
    void replace(UUID itemId, AttachmentService.Stored content, int version, String note, Integer restoredFrom,
                 UUID by, long archivedBytes) {
        jdbc.sql("""
                UPDATE drive_items
                SET object_key = :key, thumb_key = :thumb, preview_key = NULL, mime_type = :mime, size = :size,
                    play_key = NULL, play_size = NULL, play_state = NULL,
                    width = :width, height = :height, version = :version, version_note = :note, version_by = :by,
                    version_at = now(), restored_from = :restored, updated_by = :by, updated_at = now(),
                    versions_size = versions_size + :archived
                WHERE id = :id
                """)
            .param("id", itemId).param("key", content.key()).param("thumb", content.thumbKey())
            .param("mime", content.mimeType()).param("size", content.size()).param("width", content.width())
            .param("height", content.height()).param("version", version).param("note", note)
            .param("restored", restoredFrom).param("by", by).param("archived", archivedBytes)
            .update();
    }

    /** 留下最新的 keep 个旧版本，更早的删掉：返回删掉的那些（调用方删文件、减空间） */
    List<VersionRow> beyond(UUID itemId, int keep) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM drive_versions WHERE item_id = :item ORDER BY number DESC OFFSET :keep")
            .param("item", itemId).param("keep", keep).query(DriveVersionRepository::row).list();
    }

    /** 被换下来超过 cutoff 的旧版本，一次最多 limit 个 */
    List<VersionRow> expired(Instant cutoff, int limit) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM drive_versions WHERE replaced_at < :cutoff ORDER BY replaced_at LIMIT :limit")
            .param("cutoff", cutoff.atOffset(ZoneOffset.UTC)).param("limit", limit)
            .query(DriveVersionRepository::row).list();
    }

    /** 删掉这些旧版本，对应文件的 versions_size 减掉 */
    void delete(Collection<VersionRow> rows) {
        for (var v : rows) {
            int n = jdbc.sql("DELETE FROM drive_versions WHERE id = :id").param("id", v.id()).update();
            if (n == 1) {
                jdbc.sql("UPDATE drive_items SET versions_size = greatest(versions_size - :size, 0) WHERE id = :item")
                    .param("size", v.size()).param("item", v.itemId()).update();
            }
        }
    }

    boolean setPreview(UUID versionId, String key) {
        return jdbc.sql("UPDATE drive_versions SET preview_key = :key WHERE id = :id AND preview_key IS NULL")
            .param("id", versionId).param("key", key).update() == 1;
    }

    // ---- 频道的更新提醒开关 ----

    boolean noticesOn(UUID channelId) {
        return jdbc.sql("SELECT notices FROM drive_channel_settings WHERE channel_id = :c").param("c", channelId)
            .query(Boolean.class).optional().orElse(true);
    }

    void setNotices(UUID channelId, boolean on) {
        jdbc.sql("""
                INSERT INTO drive_channel_settings (channel_id, notices) VALUES (:c, :on)
                ON CONFLICT (channel_id) DO UPDATE SET notices = excluded.notices
                """)
            .param("c", channelId).param("on", on).update();
    }

    // ---- 管理员的「空间」页 ----

    /** 这家公司在职的人各用了多少个人网盘（含回收站、旧版本），detail 是部门名（按界面语言选中文或英文） */
    List<UsageRow> people(UUID companyId, boolean english) {
        return jdbc.sql("""
                SELECT u.id, u.display_name,
                       CASE WHEN :en THEN coalesce(nullif(d.name_en, ''), d.name_zh)
                            ELSE coalesce(nullif(d.name_zh, ''), d.name_en) END AS detail,
                       coalesce((SELECT sum(i.size + i.versions_size) FROM drive_items i WHERE i.owner_id = u.id), 0) AS used,
                       q.bytes AS quota
                FROM users u
                LEFT JOIN departments d ON d.id = u.department_id
                LEFT JOIN drive_quotas q ON q.user_id = u.id
                WHERE u.company_id = :company AND u.status = 'active'
                """)
            .param("company", companyId).param("en", english)
            .query((rs, i) -> new UsageRow("user", rs.getObject("id", UUID.class), rs.getString("display_name"),
                rs.getString("detail"), rs.getLong("used"), (Long) rs.getObject("quota"), 0))
            .list();
    }

    /** 这家公司的团队各用了多少团队空间，channels 是有几个频道（不算话题） */
    List<UsageRow> teams(UUID companyId) {
        return jdbc.sql("""
                SELECT t.id, t.name,
                       coalesce((SELECT sum(i.size + i.versions_size) FROM drive_items i
                                 JOIN conversations c ON c.id = i.channel_id WHERE c.team_id = t.id), 0) AS used,
                       (SELECT count(*) FROM conversations c WHERE c.team_id = t.id AND c.parent_id IS NULL) AS channels,
                       q.bytes AS quota
                FROM teams t
                LEFT JOIN drive_team_quotas q ON q.team_id = t.id
                WHERE t.company_id = :company
                """)
            .param("company", companyId)
            .query((rs, i) -> new UsageRow("team", rs.getObject("id", UUID.class), rs.getString("name"), null,
                rs.getLong("used"), (Long) rs.getObject("quota"), rs.getInt("channels")))
            .list();
    }

    /** 这家公司回收站和旧版本一共占了多少（个人网盘和频道文件库都算） */
    long trashAndVersions(UUID companyId) {
        return jdbc.sql("""
                WITH RECURSIVE mine AS (
                    SELECT i.id, i.size, i.versions_size, i.deleted_at FROM drive_items i
                    LEFT JOIN users u ON u.id = i.owner_id
                    LEFT JOIN conversations c ON c.id = i.channel_id
                    LEFT JOIN teams t ON t.id = c.team_id
                    WHERE u.company_id = :company OR t.company_id = :company
                ), bin AS (
                    SELECT id, size + versions_size AS size FROM mine WHERE deleted_at IS NOT NULL
                    UNION
                    SELECT c.id, c.size + c.versions_size FROM drive_items c JOIN bin ON c.parent_id = bin.id
                )
                SELECT (SELECT coalesce(sum(size), 0) FROM bin)
                       + (SELECT coalesce(sum(versions_size), 0) FROM mine
                          WHERE id NOT IN (SELECT id FROM bin))
                """)
            .param("company", companyId).query(Long.class).single();
    }

    private static VersionRow row(ResultSet rs, int n) throws SQLException {
        return new VersionRow(rs.getObject("id", UUID.class), rs.getObject("item_id", UUID.class), rs.getInt("number"),
            rs.getString("object_key"), rs.getString("thumb_key"), rs.getString("preview_key"), rs.getString("mime_type"),
            rs.getLong("size"), (Integer) rs.getObject("width"), (Integer) rs.getObject("height"), rs.getString("note"),
            (Integer) rs.getObject("restored_from"), rs.getObject("created_by", UUID.class),
            rs.getObject("created_at", OffsetDateTime.class).toInstant(),
            rs.getObject("replaced_at", OffsetDateTime.class).toInstant());
    }
}
