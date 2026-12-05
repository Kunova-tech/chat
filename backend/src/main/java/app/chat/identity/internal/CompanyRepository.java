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
 * 公司。现在只有一家 kunzz：所有人都在里面，登录、申请都不用填公司。
 * 表还是按多家公司建的（code 全局唯一，建好不能改），别的公司的老数据留着，但那些人登录不了。
 */
@Repository
class CompanyRepository {

    /** 唯一的公司（V8 建的），所有账号、申请、团队都归它。 */
    static final String KUNZZ = "kunzz";

    record CompanyRow(UUID id, String code, String name, Instant createdAt, Instant disabledAt) {
    }

    private static final String COLUMNS = "id, code, name, created_at, disabled_at";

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

    List<CompanyRow> findAll() {
        return jdbc.sql("SELECT " + COLUMNS + " FROM companies ORDER BY created_at, code")
            .query(CompanyRepository::map)
            .list();
    }

    private static CompanyRow map(ResultSet rs, int row) throws SQLException {
        return new CompanyRow(
            rs.getObject("id", UUID.class),
            rs.getString("code"),
            rs.getString("name"),
            rs.getObject("created_at", OffsetDateTime.class).toInstant(),
            instant(rs, "disabled_at"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
