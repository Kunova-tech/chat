package app.chat.identity;

import app.chat.support.IntegrationTest;
import app.chat.support.TestAccounts;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V8 的表结构：公司、邮箱在公司内唯一、用户名在公司内唯一、公司 ID 格式、真名长度。
 * 数据库是所有测试共用的，所以每个用例自己建新公司、用不重复的邮箱。
 */
class MigrationTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Test
    void kunzzExists() {
        var name = jdbc.sql("SELECT name FROM companies WHERE code = 'kunzz'").query(String.class).single();
        assertThat(name).isEqualTo(TestAccounts.KUNZZ_NAME);
    }

    @Test
    void sameEmailInTwoCompanies() {
        var a = newCompany();
        var b = newCompany();
        var email = uniqueEmail("a");
        insertUser(a, email, "active", null);
        insertUser(b, email, "active", null);

        assertThatThrownBy(() -> insertUser(a, email, "active", null)).isInstanceOf(DuplicateKeyException.class);
        // 被拒的申请不占邮箱：同一个人可以重新申请
        insertUser(a, email, "rejected", null);
    }

    @Test
    void usernameUniquePerCompany() {
        var a = newCompany();
        var b = newCompany();
        insertUser(a, uniqueEmail("hms1"), "active", "hms");

        assertThatThrownBy(() -> insertUser(a, uniqueEmail("hms2"), "active", "hms"))
            .isInstanceOf(DuplicateKeyException.class);
        insertUser(b, uniqueEmail("hms3"), "active", "hms");
    }

    @Test
    void codeFormat() {
        for (var code : new String[] {"Kunzz", "k", "-ab"}) {
            assertThatThrownBy(() -> insertCompany(code)).as(code).isInstanceOf(DataIntegrityViolationException.class);
        }
    }

    @Test
    void displayNameAllows80() {
        var name = "名".repeat(80);
        var id = insertUser(newCompany(), uniqueEmail("long"), "active", null, name);
        var stored = jdbc.sql("SELECT display_name FROM users WHERE id = :id").param("id", id)
            .query(String.class).single();
        assertThat(stored).isEqualTo(name);
    }

    private UUID newCompany() {
        return insertCompany("t" + UUID.randomUUID().toString().substring(0, 8));
    }

    private UUID insertCompany(String code) {
        return jdbc.sql("INSERT INTO companies (code, name) VALUES (:code, :code) RETURNING id")
            .param("code", code)
            .query(UUID.class)
            .single();
    }

    private UUID insertUser(UUID companyId, String email, String status, String username) {
        return insertUser(companyId, email, status, username, "Test User");
    }

    private UUID insertUser(UUID companyId, String email, String status, String username, String displayName) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, company_id, email, display_name, status, username)
                VALUES (:id, :company, :email, :name, :status, :username)
                """)
            .param("id", id)
            .param("company", companyId)
            .param("email", email)
            .param("name", displayName)
            .param("status", status)
            .param("username", username)
            .update();
        return id;
    }
}
