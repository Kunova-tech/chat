package app.chat.identity.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * 哪家公司的部门跟着 AIOS 的哪个集团或公司（表 aios_links，ADR-0042）。一家公司最多跟一个，
 * 一个集团（公司）也只能给一家（唯一索引 aios_links_entity_key）。
 */
@Repository
class AiosLinkRepository {

    /**
     * problem 是现在拿不到名单的原因，拿得到是 null；problemSeen 是超级管理员点过「先留着」。
     * merchantId、merchantName 在升级以后第一次更新之前是空的。
     */
    record Link(UUID companyId, String entityId, String entityType, String entityName, String merchantId, String merchantName,
                Instant lastOkAt, AiosProblem problem, boolean problemSeen) {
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

    /** 这个集团（公司）已经开给了哪家，停用的公司也算。 */
    Optional<UUID> companyOf(String entityId) {
        return jdbc.sql("SELECT company_id FROM aios_links WHERE entity_id = :entity").param("entity", entityId)
            .query(UUID.class).optional();
    }

    /** 所有的连接，停用的公司也算（「所有公司」页用）。 */
    List<Link> all() {
        return jdbc.sql("SELECT * FROM aios_links ORDER BY company_id").query(AiosLinkRepository::map).list();
    }

    /** 没停用的公司里跟着 AIOS 的：每分钟更新这些。 */
    List<UUID> active() {
        return jdbc.sql("""
                SELECT l.company_id FROM aios_links l JOIN companies c ON c.id = l.company_id
                 WHERE c.disabled_at IS NULL ORDER BY l.company_id
                """)
            .query(UUID.class).list();
    }

    /** 事务里锁住这家公司的连接：连上、更新、断开一个一个来。 */
    void lock(UUID companyId) {
        jdbc.sql("SELECT id FROM companies WHERE id = :company FOR NO KEY UPDATE").param("company", companyId)
            .query(UUID.class).optional();
    }

    /** 连上（刚拿到过名单）。别的公司已经连了它：DuplicateKeyException。 */
    void insert(UUID companyId, AiosClient.Entity entity, UUID actorId, Instant now) {
        jdbc.sql("""
                INSERT INTO aios_links (company_id, entity_id, entity_type, entity_name, merchant_id, merchant_name, work,
                                        started_by, started_at, last_ok_at)
                VALUES (:company, :entity, :type, :name, :merchant, :merchantName, :work, :actor, :now, :now)
                """)
            .param("company", companyId)
            .param("entity", entity.id())
            .param("type", entity.type())
            .param("name", entity.name())
            .param("merchant", entity.merchant().id())
            .param("merchantName", entity.merchant().name())
            .param("work", entity.merchant().work())
            .param("actor", actorId)
            .param("now", java.sql.Timestamp.from(now))
            .update();
    }

    /** 这一次拿到了名单。 */
    void succeeded(UUID companyId, AiosClient.Entity entity, Instant now) {
        jdbc.sql("""
                UPDATE aios_links
                   SET entity_type = :type, entity_name = :name, merchant_id = :merchant, merchant_name = :merchantName,
                       work = :work, last_ok_at = :now, problem = NULL, problem_seen = false
                 WHERE company_id = :company
                """)
            .param("company", companyId)
            .param("type", entity.type())
            .param("name", entity.name())
            .param("merchant", entity.merchant().id())
            .param("merchantName", entity.merchant().name())
            .param("work", entity.merchant().work())
            .param("now", java.sql.Timestamp.from(now))
            .update();
    }

    /** 这一次没拿到。返回是不是刚开始出问题（或者换了一种问题），日志只记这种时候。 */
    boolean failed(UUID companyId, AiosProblem problem) {
        return jdbc.sql("""
                UPDATE aios_links SET problem = :problem, problem_seen = false
                 WHERE company_id = :company AND problem IS DISTINCT FROM :problem
                """)
            .param("company", companyId)
            .param("problem", problem.name())
            .update() > 0;
    }

    /** 「先留着」：现在这个问题知道了。 */
    void sawProblem(UUID companyId) {
        jdbc.sql("UPDATE aios_links SET problem_seen = true WHERE company_id = :company AND problem IS NOT NULL")
            .param("company", companyId).update();
    }

    boolean delete(UUID companyId) {
        return jdbc.sql("DELETE FROM aios_links WHERE company_id = :company").param("company", companyId).update() > 0;
    }

    private static Link map(ResultSet rs, int row) throws SQLException {
        var problem = rs.getString("problem");
        return new Link(rs.getObject("company_id", UUID.class), rs.getString("entity_id"), rs.getString("entity_type"),
            rs.getString("entity_name"), rs.getString("merchant_id"), rs.getString("merchant_name"),
            rs.getTimestamp("last_ok_at").toInstant(), problem == null ? null : AiosProblem.valueOf(problem),
            rs.getBoolean("problem_seen"));
    }
}
