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

/** 公司。code 是公司 ID（登录名 @ 后面那段），全局唯一，建好不能改。 */
@Repository
class CompanyRepository {

    /** 升级前的账号和团队都归这家公司（V8 建的）。 */
    static final String KUNZZ = "kunzz";

    record CompanyRow(UUID id, String code, String name, Instant createdAt, Instant disabledAt) {
    }

    private static final String COLUMNS = "id, code, name, created_at, disabled_at";

    private final JdbcClient jdbc;

    CompanyRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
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

    List<CompanyRow> findAll() {
        return jdbc.sql("SELECT " + COLUMNS + " FROM companies ORDER BY created_at, code")
            .query(CompanyRepository::map)
            .list();
    }

    /** 公司和它的人数：员工（能用的和停用的）、等审核的申请。 */
    record CompanyStats(CompanyRow company, int employeeCount, int pendingCount) {
    }

    private static final String STATS = """
        SELECT c.id, c.code, c.name, c.created_at, c.disabled_at,
               count(u.id) FILTER (WHERE u.status IN ('active', 'disabled')) AS employee_count,
               count(u.id) FILTER (WHERE u.status = 'pending') AS pending_count
          FROM companies c LEFT JOIN users u ON u.company_id = c.id
        """;

    /** 所有公司和人数（平台后台的公司列表），先建的在前。 */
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
     * 锁住公司这一行直到事务结束。平台后台停用、恢复公司和给公司加超级管理员都先锁，
     * 同时来的两个操作一个一个做（不会在停用的同时给它建出一个能用的超级管理员）。
     */
    Optional<CompanyRow> lockById(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM companies WHERE id = :id FOR UPDATE")
            .param("id", id)
            .query(CompanyRepository::map)
            .optional();
    }

    /** 改公司名字（只有启动时修正开发用的 dev 公司用到）。 */
    void rename(UUID id, String name) {
        jdbc.sql("UPDATE companies SET name = :name WHERE id = :id")
            .param("id", id)
            .param("name", name)
            .update();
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
        return new CompanyStats(map(rs, row), rs.getInt("employee_count"), rs.getInt("pending_count"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
