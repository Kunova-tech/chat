package app.chat.identity.internal;

import app.chat.identity.Department;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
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
     */
    record Row(UUID id, String nameZh, String nameEn, String icon, UUID headId, String headName, int memberCount) {
    }

    private final JdbcClient jdbc;

    DepartmentRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 本公司的部门和人数，按中文名（没有就英文名）排。 */
    List<Row> list(UUID companyId) {
        return jdbc.sql("""
                SELECT d.id, d.name_zh, d.name_en, d.icon, h.id AS head_id, h.display_name AS head_name,
                       (SELECT count(*) FROM users u
                         WHERE u.department_id = d.id AND u.status IN ('active', 'disabled')) AS members
                  FROM departments d
                  LEFT JOIN users h ON h.id = d.head_id AND h.department_id = d.id AND h.status IN ('active', 'disabled')
                 WHERE d.company_id = :company
                 ORDER BY lower(coalesce(d.name_zh, d.name_en)), d.id
                """)
            .param("company", companyId)
            .query((rs, n) -> new Row(rs.getObject("id", UUID.class), rs.getString("name_zh"), rs.getString("name_en"),
                rs.getString("icon"), rs.getObject("head_id", UUID.class), rs.getString("head_name"), rs.getInt("members")))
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

    void setHead(UUID id, UUID headId) {
        jdbc.sql("UPDATE departments SET head_id = :head, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("head", headId)
            .update();
    }

    /** 这个人换到了别的部门（或不在任何部门）：他原来当负责人的部门不再有负责人。 */
    void dropHead(UUID userId, UUID keepDepartmentId) {
        jdbc.sql("""
                UPDATE departments SET head_id = NULL, updated_at = now()
                 WHERE head_id = :user AND id IS DISTINCT FROM :keep
                """)
            .param("user", userId)
            .param("keep", keepDepartmentId)
            .update();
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
        return jdbc.sql("SELECT id FROM users WHERE department_id = :id AND status IN ('active', 'disabled')")
            .param("id", id)
            .query(UUID.class)
            .list();
    }

    /** 删掉的员工身上还挂着这个部门：删部门前先摘掉（删掉的人不显示部门）。 */
    void detachDeletedUsers(UUID id) {
        jdbc.sql("UPDATE users SET department_id = NULL WHERE department_id = :id AND status NOT IN ('active', 'disabled')")
            .param("id", id)
            .update();
    }

    private static Department map(ResultSet rs, int row) throws SQLException {
        return new Department(rs.getObject("id", UUID.class), rs.getString("name_zh"), rs.getString("name_en"));
    }
}
