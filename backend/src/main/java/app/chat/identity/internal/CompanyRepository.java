package app.chat.identity.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * 公司（ADR-0025）：超级管理员在「公司」页开新公司、停用和恢复。公司之间完全隔开。
 * code 是以前「用户名@公司ID」登录时的公司 ID，现在界面上不显示，新公司自动生成一个（'c' + 8 位小写字母数字）。
 * 公司不能删，只能停用：停用了这家公司的人都登录不了。
 */
@Repository
class CompanyRepository {

    /** 第一家公司（V8 建的）。开发用的 admin@chat.test 和启动时按 PLATFORM_ADMIN_EMAIL 建的第一个管理员都在这里。 */
    static final String KUNZZ = "kunzz";

    record CompanyRow(UUID id, String code, String name, Instant createdAt, Instant disabledAt) {
    }

    /** 公司和它的人数：员工（能用的和停用的）、能用的管理员。 */
    record CompanyStats(CompanyRow company, int employeeCount, int adminCount) {
    }

    private static final String COLUMNS = "id, code, name, created_at, disabled_at";

    private static final String STATS = """
        SELECT c.id, c.code, c.name, c.created_at, c.disabled_at,
               count(u.id) FILTER (WHERE u.status IN ('active', 'disabled')) AS employee_count,
               count(u.id) FILTER (WHERE u.status = 'active' AND u.company_role = 'superadmin') AS admin_count
          FROM companies c LEFT JOIN users u ON u.company_id = c.id
        """;

    /** 开公司时串行用的锁（pg_advisory_xact_lock 的键，随便定的一个数）：两个人同时开同名公司，后一个看得到前一个。 */
    private static final long CREATE_LOCK = 0x636f6d70616e79L;

    private final JdbcClient jdbc;

    CompanyRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** kunzz 那一行。V8 一定建了它，找不到就是数据库坏了，直接抛异常。 */
    CompanyRow home() {
        return findByCode(KUNZZ).orElseThrow(() -> new IllegalStateException("Company kunzz is missing"));
    }

    Optional<CompanyRow> findByCode(String code) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM companies WHERE code = :code")
            .param("code", code)
            .query(CompanyRepository::map)
            .optional();
    }

    Optional<CompanyRow> findById(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM companies WHERE id = :id")
            .param("id", id)
            .query(CompanyRepository::map)
            .optional();
    }

    /** 所有公司和人数（「公司」页的列表），先建的在前。 */
    List<CompanyStats> findAllStats() {
        return jdbc.sql(STATS + " GROUP BY c.id ORDER BY c.created_at, c.code")
            .query(CompanyRepository::mapStats)
            .list();
    }

    Optional<CompanyStats> findStats(UUID id) {
        return jdbc.sql(STATS + " WHERE c.id = :id GROUP BY c.id")
            .param("id", id)
            .query(CompanyRepository::mapStats)
            .optional();
    }

    /**
     * 锁住公司这一行直到事务结束。停用、恢复公司和给公司加管理员都先锁，
     * 同时来的两个操作一个一个做（不会在停用的同时给它建出一个能用的管理员）。
     */
    Optional<CompanyRow> lockById(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM companies WHERE id = :id FOR UPDATE")
            .param("id", id)
            .query(CompanyRepository::map)
            .optional();
    }

    /** 在事务里调：到事务结束前别的开公司操作都等着（名字查重和插入之间不会插进别人）。 */
    void lockForCreate() {
        jdbc.sql("SELECT pg_advisory_xact_lock(:key)").param("key", CREATE_LOCK).query((rs, row) -> 1).list();
    }

    /** 有没有公司叫这个名字（去掉前后空格、不分大小写）。 */
    boolean nameTaken(String name) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM companies WHERE lower(trim(name)) = lower(trim(:name)))")
            .param("name", name)
            .query(Boolean.class)
            .single();
    }

    UUID insert(String code, String name) {
        var id = UUID.randomUUID();
        jdbc.sql("INSERT INTO companies (id, code, name) VALUES (:id, :code, :name)")
            .param("id", id)
            .param("code", code)
            .param("name", name)
            .update();
        return id;
    }

    void delete(UUID id) {
        jdbc.sql("DELETE FROM companies WHERE id = :id").param("id", id).update();
    }

    /** 停用时记下时间（已经停用的不改时间），恢复时清空。 */
    void setDisabled(UUID id, boolean disabled) {
        jdbc.sql("""
                UPDATE companies
                SET disabled_at = CASE WHEN :disabled THEN coalesce(disabled_at, now()) ELSE NULL END
                WHERE id = :id
                """)
            .param("id", id)
            .param("disabled", disabled)
            .update();
    }

    private static CompanyRow map(ResultSet rs, int row) throws SQLException {
        return new CompanyRow(
            rs.getObject("id", UUID.class),
            rs.getString("code"),
            rs.getString("name"),
            rs.getObject("created_at", OffsetDateTime.class).toInstant(),
            instant(rs, "disabled_at"));
    }

    private static CompanyStats mapStats(ResultSet rs, int row) throws SQLException {
        return new CompanyStats(map(rs, row), rs.getInt("employee_count"), rs.getInt("admin_count"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
