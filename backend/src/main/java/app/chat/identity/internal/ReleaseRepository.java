package app.chat.identity.internal;

import app.chat.identity.ReleaseLookup.Brief;
import app.chat.identity.internal.ReleaseDtos.Content;
import app.chat.identity.internal.ReleaseDtos.Draft;
import app.chat.identity.internal.ReleaseDtos.Release;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

/** release_notes、release_reads 表（V82、V86）。 */
@Repository
class ReleaseRepository {

    /** 建号之前发的算读过：新来的人铃铛上不会一下冒出一堆。 */
    private static final String PUBLISHED = """
        SELECT r.id, r.major, r.minor, r.patch, r.content, r.published_at, p.display_name AS publisher,
               (r.published_at < me.created_at OR rr.user_id IS NOT NULL) AS read
          FROM release_notes r
          JOIN users me ON me.id = :user
          LEFT JOIN release_reads rr ON rr.release_id = r.id AND rr.user_id = me.id
          LEFT JOIN users p ON p.id = r.published_by
         WHERE r.published_at IS NOT NULL
        """;
    private static final String NEWEST_FIRST = " ORDER BY major DESC, minor DESC, patch DESC";

    private final JdbcClient jdbc;
    private final JsonMapper json;

    ReleaseRepository(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    /** 存草稿、发布排队做：两个人同时点也不会撞号、冒出两份草稿。事务结束自己放开。 */
    void lock() {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended('release_notes', 0))").query((rs, n) -> 1).list();
    }

    /** 发布过的，新的在前；读没读按 userId 算。 */
    List<Release> published(UUID userId) {
        return jdbc.sql(PUBLISHED + NEWEST_FIRST).param("user", userId).query(this::release).list();
    }

    Optional<Release> published(UUID userId, UUID id) {
        return jdbc.sql(PUBLISHED + " AND r.id = :id").param("user", userId).param("id", id)
            .query(this::release).optional();
    }

    List<Brief> briefs(Collection<UUID> ids) {
        return ids.isEmpty() ? List.of() : jdbc.sql("""
                SELECT id, major, minor, patch, content FROM release_notes
                 WHERE published_at IS NOT NULL AND id IN (:ids)
                """).param("ids", ids).query((rs, n) -> {
                    var content = content(rs);
                    return new Brief(rs.getObject("id", UUID.class), version(rs).toString(), content.title(),
                        content.bodyEn() == null ? null : content.titleEn());
                }).list();
    }

    Optional<ReleaseVersion> latest() {
        return jdbc.sql("SELECT major, minor, patch FROM release_notes WHERE published_at IS NOT NULL"
                + NEWEST_FIRST + " LIMIT 1")
            .query((rs, n) -> version(rs)).optional();
    }

    Optional<Draft> draft() {
        return jdbc.sql("SELECT content, level, updated_at FROM release_notes WHERE published_at IS NULL")
            .query((rs, n) -> new Draft(content(rs), rs.getString("level"),
                rs.getObject("updated_at", OffsetDateTime.class).toInstant()))
            .optional();
    }

    void deleteDraft() {
        jdbc.sql("DELETE FROM release_notes WHERE published_at IS NULL").update();
    }

    void insertDraft(Content content, String level) {
        jdbc.sql("INSERT INTO release_notes (id, content, level) VALUES (:id, CAST(:content AS jsonb), :level)")
            .param("id", UUID.randomUUID()).param("content", json.writeValueAsString(content)).param("level", level)
            .update();
    }

    UUID insertPublished(ReleaseVersion version, Content content, String level, UUID publisher) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO release_notes (id, major, minor, patch, content, level, published_by, published_at)
                VALUES (:id, :major, :minor, :patch, CAST(:content AS jsonb), :level, :publisher, now())
                """)
            .param("id", id).param("major", version.major()).param("minor", version.minor())
            .param("patch", version.patch()).param("content", json.writeValueAsString(content))
            .param("level", level).param("publisher", publisher).update();
        return id;
    }

    /** 改发布过的内容，版本号和发布时间不变。没有这一版返回 false。 */
    boolean updatePublished(UUID id, Content content) {
        return jdbc.sql("""
                UPDATE release_notes SET content = CAST(:content AS jsonb), updated_at = now()
                 WHERE id = :id AND published_at IS NOT NULL
                """)
            .param("id", id).param("content", json.writeValueAsString(content)).update() > 0;
    }

    /** 删掉发布过的一版（谁读过的记录跟着没了）。没有这一版返回 false。 */
    boolean deletePublished(UUID id) {
        return jdbc.sql("DELETE FROM release_notes WHERE id = :id AND published_at IS NOT NULL")
            .param("id", id).update() > 0;
    }

    /** 标成读过；没有这一版、本来就读过返回 false。 */
    boolean markRead(UUID userId, UUID id) {
        return jdbc.sql("""
                INSERT INTO release_reads (user_id, release_id)
                SELECT :user, id FROM release_notes WHERE id = :id AND published_at IS NOT NULL
                ON CONFLICT DO NOTHING
                """).param("user", userId).param("id", id).update() > 0;
    }

    boolean markAllRead(UUID userId) {
        return jdbc.sql("""
                INSERT INTO release_reads (user_id, release_id)
                SELECT :user, id FROM release_notes WHERE published_at IS NOT NULL
                ON CONFLICT DO NOTHING
                """).param("user", userId).update() > 0;
    }

    /** 所有公司里能登录的人。 */
    List<UUID> everyone() {
        return jdbc.sql("""
                SELECT u.id FROM users u JOIN companies c ON c.id = u.company_id
                 WHERE u.status = 'active' AND c.disabled_at IS NULL
                """).query(UUID.class).list();
    }

    private Release release(ResultSet rs, int row) throws SQLException {
        return new Release(rs.getObject("id", UUID.class), version(rs).toString(),
            rs.getObject("published_at", OffsetDateTime.class).toInstant(), rs.getBoolean("read"),
            rs.getString("publisher"), content(rs));
    }

    private static ReleaseVersion version(ResultSet rs) throws SQLException {
        return new ReleaseVersion(rs.getInt("major"), rs.getInt("minor"), rs.getInt("patch"));
    }

    private Content content(ResultSet rs) throws SQLException {
        return json.readValue(rs.getString("content"), Content.class);
    }
}
