package app.chat.identity;

import app.chat.support.IntegrationTest;
import app.chat.support.TestAccounts;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.springframework.core.io.ClassPathResource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V8 和 V46 的表结构：公司、邮箱全局唯一（V46）、用户名在公司内唯一、公司 ID 格式、真名长度。
 * 数据库是所有测试共用的，所以每个用例自己建新公司、用不重复的邮箱。
 */
class MigrationTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Test
    void kunzzExists() {
        var name = jdbc.sql("SELECT name FROM companies WHERE code = 'kunzz'").query(String.class).single();
        assertThat(name).isEqualTo(TestAccounts.KUNZZ_NAME);
        // V46 只停用别的公司，kunzz 照常能用
        var disabled = jdbc.sql("SELECT disabled_at IS NOT NULL FROM companies WHERE code = 'kunzz'")
            .query(Boolean.class).single();
        assertThat(disabled).isFalse();
    }

    /** V46：邮箱全局唯一（不管哪家公司），被拒的申请不占邮箱。 */
    @Test
    void emailUniqueAcrossCompanies() {
        var a = newCompany();
        var b = newCompany();
        var email = uniqueEmail("a");
        insertUser(a, email, "active", null);

        assertThatThrownBy(() -> insertUser(b, email, "active", null)).isInstanceOf(DuplicateKeyException.class);
        assertThatThrownBy(() -> insertUser(a, email, "disabled", null)).isInstanceOf(DuplicateKeyException.class);
        // 被拒的申请不占邮箱：同一个人可以重新申请
        insertUser(a, email, "rejected", null);
        insertUser(b, email, "rejected", null);
    }

    /** V46 加的索引在。 */
    @Test
    void multiCompanyIndexesExist() {
        var names = jdbc.sql("""
                SELECT indexname FROM pg_indexes
                 WHERE indexname IN ('users_email_global_key', 'users_company_status_idx', 'teams_company_idx',
                                     'users_company_email_key')
                """)
            .query(String.class).list();
        assertThat(names).containsExactlyInAnyOrder("users_email_global_key", "users_company_status_idx",
            "teams_company_idx");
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

    @Test
    void setPasswordTokensAreAllowed() {
        var userId = accounts.employee(uniqueEmail("tok"), "Tok");

        insertToken(userId, "set_password");

        assertThatThrownBy(() -> insertToken(userId, "bogus")).isInstanceOf(DataIntegrityViolationException.class);
    }

    /** V9 里清临时密码的那句 UPDATE 在测试库上只跑过一次：把它从脚本里读出来再跑一遍。 */
    @Test
    void tempPasswordCleanupStatement() throws Exception {
        var script = new String(new ClassPathResource("db/migration/V9__single_company.sql").getInputStream()
            .readAllBytes(), StandardCharsets.UTF_8);
        var update = java.util.Arrays.stream(script.split(";"))
            .map(part -> part.replaceAll("(?m)^\\s*--.*$", "").trim())
            .filter(part -> part.toUpperCase().startsWith("UPDATE USERS"))
            .findFirst().orElseThrow();
        var id = accounts.employee(uniqueEmail("temp"), "Temp");
        // 像上线前刚拿到临时密码、还没改的人
        jdbc.sql("""
                UPDATE users SET must_change_password = true, temp_password_expires_at = now() + interval '1 hour'
                WHERE id = :id
                """)
            .param("id", id).update();

        jdbc.sql(update).update();

        var cleaned = jdbc.sql("""
                SELECT password_hash IS NULL AND NOT must_change_password AND temp_password_expires_at IS NULL
                  FROM users WHERE id = :id
                """)
            .param("id", id).query(Boolean.class).single();
        assertThat(cleaned).isTrue();
    }

    private void insertToken(UUID userId, String purpose) {
        jdbc.sql("""
                INSERT INTO user_tokens (id, user_id, purpose, token_hash, expires_at)
                VALUES (:id, :user, :purpose, :hash, now() + interval '1 hour')
                """)
            .param("id", UUID.randomUUID())
            .param("user", userId)
            .param("purpose", purpose)
            .param("hash", UUID.randomUUID().toString().replace("-", ""))
            .update();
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
