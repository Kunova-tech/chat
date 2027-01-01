package app.chat.identity.internal;

import app.chat.identity.Department;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 部门表（ADR-0026）。只按公司查、改；名字的重复由唯一索引挡（大小写不同算一样）。 */
@Repository
class DepartmentRepository {

    /**
     * 管理后台的一行：部门、图标（一个表情，没有是 null）、负责人（还在这个部门里才算，没有是 null）
     * 和现在有几个人（能用的和停用的员工）在里面。
     * aiosId 是对上的 AIOS 部门（ADR-0042），没有是 null；aiosGone 是 AIOS 已经删了它、因为还有人先留着；
     * aiosCompany 是集团下面哪一家公司的部门，集团自己的是 null。
     */
    record Row(UUID id, String nameZh, String nameEn, String icon, int memberCount, String aiosId, boolean aiosGone,
               String aiosCompany) {

        Row withoutEnglish() {
            return new Row(id, nameZh, null, icon, memberCount, aiosId, aiosGone, aiosCompany);
        }
    }

    private final JdbcClient jdbc;

    DepartmentRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 部门属于哪家公司。 */
    Optional<UUID> companyOf(UUID id) {
        return jdbc.sql("SELECT company_id FROM departments WHERE id = :id").param("id", id).query(UUID.class).optional();
    }

    /** 部门里在职的人（能登录、没停用），按名字排。 */
    List<UUID> activeMemberIds(UUID id) {
        return jdbc.sql("""
                SELECT u.id FROM department_people p JOIN users u ON u.id = p.user_id
                 WHERE p.department_id = :id AND u.status = 'active'
                 ORDER BY lower(u.display_name), u.id
                """)
            .param("id", id).query(UUID.class).list();
    }

    /** 本公司的部门和人数，按中文名（没有就英文名）排。 */
    List<Row> list(UUID companyId) {
        return jdbc.sql("""
                SELECT d.id, d.name_zh, d.name_en, d.icon, d.aios_id, d.aios_gone_at IS NOT NULL AS aios_gone, d.aios_company,
                       (SELECT count(*) FROM department_people p JOIN users u ON u.id = p.user_id
                         WHERE p.department_id = d.id AND u.status IN ('active', 'disabled')) AS members
                  FROM departments d
                 WHERE d.company_id = :company
                 ORDER BY lower(coalesce(d.name_zh, d.name_en)), d.id
                """)
            .param("company", companyId)
            .query((rs, n) -> new Row(rs.getObject("id", UUID.class), rs.getString("name_zh"), rs.getString("name_en"),
                rs.getString("icon"), rs.getInt("members"), rs.getString("aios_id"), rs.getBoolean("aios_gone"), rs.getString("aios_company")))
            .list();
    }

    Optional<Department> find(UUID companyId, UUID id) {
        return jdbc.sql("SELECT id, name_zh, name_en FROM departments WHERE id = :id AND company_id = :company")
            .param("id", id)
            .param("company", companyId)
            .query(DepartmentRepository::map)
            .optional();
    }

    /** 中文名或英文名等于 name 的部门（大小写不同算一样），先认中文名。 */
    Optional<Department> findByName(UUID companyId, String name) {
        return jdbc.sql("""
                SELECT id, name_zh, name_en FROM departments
                 WHERE company_id = :company AND (lower(name_zh) = lower(:name) OR lower(name_en) = lower(:name))
                 ORDER BY (lower(name_zh) = lower(:name)) DESC NULLS LAST
                 LIMIT 1
                """)
            .param("company", companyId)
            .param("name", name)
            .query(DepartmentRepository::map)
            .optional();
    }

    UUID insert(UUID companyId, String nameZh, String nameEn) {
        var id = UUID.randomUUID();
        jdbc.sql("INSERT INTO departments (id, company_id, name_zh, name_en) VALUES (:id, :company, :zh, :en)")
            .param("id", id)
            .param("company", companyId)
            .param("zh", nameZh)
            .param("en", nameEn)
            .update();
        return id;
    }

    void update(UUID id, String nameZh, String nameEn, String icon) {
        jdbc.sql("UPDATE departments SET name_zh = :zh, name_en = :en, icon = :icon, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("zh", nameZh)
            .param("en", nameEn)
            .param("icon", icon)
            .update();
    }

    /** 对上 AIOS 的部门并用它的名字（ADR-0042）。 */
    void follow(UUID id, String aiosId, String name, String company) {
        jdbc.sql("""
                UPDATE departments
                   SET aios_id = :aios, aios_gone_at = NULL, name_en = :name, aios_company = :company, updated_at = now()
                 WHERE id = :id
                """)
            .param("id", id)
            .param("aios", aiosId)
            .param("name", name)
            .param("company", company)
            .update();
    }

    /** 同一个事务里马上要用 follow 写新的编号和名字：先腾出现在的，免得两个部门对调时撞上唯一索引。 */
    void stepAside(UUID id) {
        jdbc.sql("UPDATE departments SET aios_id = NULL, name_en = '~' || id WHERE id = :id").param("id", id).update();
    }

    /** aiosId 空的是「只在 chat」；gone 是 AIOS 已经删了，记下第一次发现的时间。 */
    void setAios(UUID id, String aiosId, boolean gone) {
        jdbc.sql("""
                UPDATE departments
                   SET aios_id = :aios, aios_gone_at = CASE WHEN :gone THEN coalesce(aios_gone_at, now()) END,
                       aios_company = CASE WHEN :gone THEN aios_company END
                 WHERE id = :id
                """)
            .param("id", id)
            .param("aios", aiosId)
            .param("gone", gone)
            .update();
    }

    /** 不跟 AIOS 了：都变回只在 chat 的部门，名字留着。 */
    void forgetAios(UUID companyId) {
        jdbc.sql("""
                UPDATE departments SET aios_id = NULL, aios_gone_at = NULL, aios_company = NULL
                 WHERE company_id = :company AND aios_id IS NOT NULL
                """)
            .param("company", companyId)
            .update();
    }

    /** 每家公司有几个部门现在跟着 AIOS（「所有公司」页用）。 */
    Map<UUID, Integer> followingCounts() {
        var counts = new HashMap<UUID, Integer>();
        jdbc.sql("""
                SELECT company_id, count(*) AS n FROM departments
                 WHERE aios_id IS NOT NULL AND aios_gone_at IS NULL GROUP BY company_id
                """)
            .query(rs -> {
                counts.put(rs.getObject("company_id", UUID.class), rs.getInt("n"));
            });
        return counts;
    }

    /** 永久删除公司时（账号已经删掉以后）删掉这家公司的所有部门。 */
    void deleteAllOf(UUID companyId) {
        jdbc.sql("DELETE FROM departments WHERE company_id = :company").param("company", companyId).update();
    }

    void delete(UUID id) {
        jdbc.sql("DELETE FROM departments WHERE id = :id").param("id", id).update();
    }

    /** 部门里的人：能用的和停用的员工 id（改名后给他们推新的部门名）。 */
    List<UUID> memberIds(UUID id) {
        return jdbc.sql("""
                SELECT u.id FROM department_people p JOIN users u ON u.id = p.user_id
                 WHERE p.department_id = :id AND u.status IN ('active', 'disabled')
                """)
            .param("id", id)
            .query(UUID.class)
            .list();
    }

    /** 删掉的员工身上还挂着这个部门：删部门前先摘掉（删掉的人不显示部门）。 */
    void detachDeletedUsers(UUID id) {
        jdbc.sql("UPDATE users SET department_id = NULL WHERE department_id = :id AND status NOT IN ('active', 'disabled')")
            .param("id", id)
            .update();
        jdbc.sql("""
                DELETE FROM user_more_departments m USING users u
                 WHERE u.id = m.user_id AND m.department_id = :id AND u.status NOT IN ('active', 'disabled')
                """)
            .param("id", id)
            .update();
    }

    private static Department map(ResultSet rs, int row) throws SQLException {
        return new Department(rs.getObject("id", UUID.class), rs.getString("name_zh"), rs.getString("name_en"));
    }
}
