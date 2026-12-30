package app.chat.identity.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 哪家公司的部门跟着 AIOS 的哪个集团或公司（表 aios_links，ADR-0042）。一家公司最多跟一个。 */
@Repository
class AiosLinkRepository {

    /** problem 是现在拿不到名单的原因，拿得到是 null。 */
    record Link(UUID companyId, String entityId, String entityName, Instant lastOkAt, AiosProblem problem) {
    }

    private final JdbcClient jdbc;

    AiosLinkRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    boolean linked(UUID companyId) {
        return find(companyId).isPresent();
    }

    Optional<Link> find(UUID companyId) {
        return jdbc.sql("SELECT * FROM aios_links WHERE company_id = :company").param("company", companyId)
            .query(AiosLinkRepository::map).optional();
    }

    /** 没停用的公司里跟着 AIOS 的。 */
    List<Link> all() {
        return jdbc.sql("""
                SELECT l.* FROM aios_links l JOIN companies c ON c.id = l.company_id
                 WHERE c.disabled_at IS NULL ORDER BY l.company_id
                """)
            .query(AiosLinkRepository::map).list();
    }

    /** 事务里锁住这家公司的连接：开始、更新、停止一个一个来。 */
    void lock(UUID companyId) {
        jdbc.sql("SELECT id FROM companies WHERE id = :company FOR NO KEY UPDATE").param("company", companyId)
            .query(UUID.class).optional();
    }

    /** 开始跟着，或者换了对照表重新保存（刚拿到过名单）。 */
    void save(UUID companyId, String entityId, String entityName, UUID actorId, Instant now) {
        jdbc.sql("""
                INSERT INTO aios_links (company_id, entity_id, entity_name, started_by, started_at, last_ok_at)
                VALUES (:company, :entity, :name, :actor, :now, :now)
                ON CONFLICT (company_id) DO UPDATE
                   SET entity_id = :entity, entity_name = :name, last_ok_at = :now, problem = NULL
                """)
            .param("company", companyId)
            .param("entity", entityId)
            .param("name", entityName)
            .param("actor", actorId)
            .param("now", java.sql.Timestamp.from(now))
            .update();
    }

    /** 这一次拿到了名单。 */
    void succeeded(UUID companyId, String entityName, Instant now) {
        jdbc.sql("UPDATE aios_links SET entity_name = :name, last_ok_at = :now, problem = NULL WHERE company_id = :company")
            .param("company", companyId)
            .param("name", entityName)
            .param("now", java.sql.Timestamp.from(now))
            .update();
    }

    /** 这一次没拿到。返回是不是刚开始出问题（或者换了一种问题），日志只记这种时候。 */
    boolean failed(UUID companyId, AiosProblem problem) {
        return jdbc.sql("""
                UPDATE aios_links SET problem = :problem
                 WHERE company_id = :company AND problem IS DISTINCT FROM :problem
                """)
            .param("company", companyId)
            .param("problem", problem.name())
            .update() > 0;
    }

    boolean delete(UUID companyId) {
        return jdbc.sql("DELETE FROM aios_links WHERE company_id = :company").param("company", companyId).update() > 0;
    }

    private static Link map(ResultSet rs, int row) throws SQLException {
        var problem = rs.getString("problem");
        return new Link(rs.getObject("company_id", UUID.class), rs.getString("entity_id"), rs.getString("entity_name"),
            rs.getTimestamp("last_ok_at").toInstant(), problem == null ? null : AiosProblem.valueOf(problem));
    }
}
