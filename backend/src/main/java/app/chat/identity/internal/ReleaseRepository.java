package app.chat.identity.internal;

import app.chat.identity.internal.ReleaseDtos.Draft;
import app.chat.identity.internal.ReleaseDtos.Item;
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

/** release_notes 表（V82）。 */
@Repository
class ReleaseRepository {

    private static final String PUBLISHED = """
        SELECT id, major, minor, patch, items, published_at FROM release_notes WHERE published_at IS NOT NULL
        """;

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

    /** 发布过的，新的在前。 */
    List<Release> published() {
        return jdbc.sql(PUBLISHED + " ORDER BY major DESC, minor DESC, patch DESC").query(this::release).list();
    }

    List<Release> published(Collection<UUID> ids) {
        return ids.isEmpty() ? List.of()
            : jdbc.sql(PUBLISHED + " AND id IN (:ids)").param("ids", ids).query(this::release).list();
    }

    Optional<ReleaseVersion> latest() {
        return jdbc.sql(PUBLISHED + " ORDER BY major DESC, minor DESC, patch DESC LIMIT 1")
            .query((rs, n) -> version(rs)).optional();
    }

    Optional<Draft> draft() {
        return jdbc.sql("SELECT items, big, updated_at FROM release_notes WHERE published_at IS NULL")
            .query((rs, n) -> new Draft(items(rs), rs.getBoolean("big"),
                rs.getObject("updated_at", OffsetDateTime.class).toInstant()))
            .optional();
    }

    void deleteDraft() {
        jdbc.sql("DELETE FROM release_notes WHERE published_at IS NULL").update();
    }

    void insertDraft(List<Item> items, boolean big) {
        jdbc.sql("INSERT INTO release_notes (id, items, big) VALUES (:id, CAST(:items AS jsonb), :big)")
            .param("id", UUID.randomUUID()).param("items", json.writeValueAsString(items)).param("big", big).update();
    }

    UUID insertPublished(ReleaseVersion version, List<Item> items) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO release_notes (id, major, minor, patch, items, published_at)
                VALUES (:id, :major, :minor, :patch, CAST(:items AS jsonb), now())
                """)
            .param("id", id).param("major", version.major()).param("minor", version.minor())
            .param("patch", version.patch()).param("items", json.writeValueAsString(items)).update();
        return id;
    }

    /** 改发布过的内容，版本号和发布时间不变。没有这一版返回 false。 */
    boolean updatePublished(UUID id, List<Item> items) {
        return jdbc.sql("""
                UPDATE release_notes SET items = CAST(:items AS jsonb), updated_at = now()
                 WHERE id = :id AND published_at IS NOT NULL
                """)
            .param("id", id).param("items", json.writeValueAsString(items)).update() > 0;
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
            rs.getObject("published_at", OffsetDateTime.class).toInstant(), items(rs));
    }

    private static ReleaseVersion version(ResultSet rs) throws SQLException {
        return new ReleaseVersion(rs.getInt("major"), rs.getInt("minor"), rs.getInt("patch"));
    }

    private List<Item> items(ResultSet rs) throws SQLException {
        return List.of(json.readValue(rs.getString("items"), Item[].class));
    }
}
