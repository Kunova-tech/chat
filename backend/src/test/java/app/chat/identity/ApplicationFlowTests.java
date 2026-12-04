package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.TestAccounts;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 新人申请加入公司：公开的公司信息、申请建出等审核的账号、重复申请不多建、旧的自助注册没了。
 * 数据库是所有测试共用的，每个用例用自己的新公司和不重复的邮箱。
 */
class ApplicationFlowTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Test
    void companyInfoIsPublic() {
        var kunzz = client().get("/api/companies/kunzz");
        assertThat(kunzz.status()).isEqualTo(200);
        assertThat(kunzz.json().path("code").asString()).isEqualTo("kunzz");
        assertThat(kunzz.json().path("name").asString()).isEqualTo(TestAccounts.KUNZZ_NAME);

        var missing = client().get("/api/companies/nosuch");
        assertThat(missing.status()).isEqualTo(404);
        assertThat(missing.code()).isEqualTo("company_not_found");

        var code = newCompanyCode();
        var id = accounts.company(code);
        jdbc.sql("UPDATE companies SET disabled_at = now() WHERE id = :id").param("id", id).update();
        var disabled = client().get("/api/companies/" + code);
        assertThat(disabled.status()).isEqualTo(404);
        assertThat(disabled.code()).isEqualTo("company_not_found");
    }

    @Test
    void applyCreatesPendingAccount() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var email = uniqueEmail("hong");

        var res = apply(code, "  Hong Ming Soon ", email);

        assertThat(res.status()).as(res.body()).isEqualTo(202);
        var row = jdbc.sql("""
                SELECT company_id, status, password_hash, username, display_name, locale FROM users WHERE email = :e
                """)
            .param("e", email)
            .query((rs, n) -> Map.of(
                "company", rs.getObject("company_id", UUID.class),
                "status", rs.getString("status"),
                "hashIsNull", rs.getString("password_hash") == null,
                "usernameIsNull", rs.getString("username") == null,
                "name", rs.getString("display_name"),
                "locale", rs.getString("locale")))
            .single();
        assertThat(row).containsEntry("company", companyId).containsEntry("status", "pending")
            .containsEntry("hashIsNull", true).containsEntry("usernameIsNull", true)
            .containsEntry("name", "Hong Ming Soon").containsEntry("locale", "en");
        var consents = jdbc.sql("""
                SELECT count(*) FROM consents c JOIN users u ON u.id = c.user_id
                WHERE u.email = :e AND c.policy_version = :v
                """)
            .param("e", email).param("v", policyVersion).query(Long.class).single();
        assertThat(consents).isEqualTo(1);
        assertThat(mail.to(email)).isEmpty();
    }

    @Test
    void applyingTwiceCreatesOneRow() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var local = "hong-" + UUID.randomUUID().toString().substring(0, 8);

        assertThat(apply(code, "Hong", Character.toUpperCase(local.charAt(0)) + local.substring(1) + "@X.test ").status())
            .isEqualTo(202);
        assertThat(apply(code, "Hong", local + "@x.test").status()).isEqualTo(202);

        assertThat(rows(companyId, local + "@x.test")).isEqualTo(1);
    }

    @Test
    void existingEmployeeEmailIsSilent() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var email = uniqueEmail("emp");
        accounts.employee(code, "u" + UUID.randomUUID().toString().substring(0, 8), email, "Employee");

        assertThat(apply(code, "Someone Else", email).status()).isEqualTo(202);

        assertThat(rows(companyId, email)).isEqualTo(1);
        var status = jdbc.sql("SELECT status FROM users WHERE company_id = :c AND email = :e")
            .param("c", companyId).param("e", email).query(String.class).single();
        assertThat(status).isEqualTo("active");
    }

    @Test
    void rejectedCanApplyAgain() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var email = uniqueEmail("again");
        assertThat(apply(code, "Again", email).status()).isEqualTo(202);
        jdbc.sql("UPDATE users SET status = 'rejected' WHERE company_id = :c AND email = :e")
            .param("c", companyId).param("e", email).update();

        assertThat(apply(code, "Again", email).status()).isEqualTo(202);

        var statuses = jdbc.sql("SELECT status FROM users WHERE company_id = :c AND email = :e ORDER BY status")
            .param("c", companyId).param("e", email).query(String.class).list();
        assertThat(statuses).containsExactly("pending", "rejected");
    }

    @Test
    void applyChecksInput() {
        var code = newCompanyCode();
        accounts.company(code);

        var unknown = apply("nosuch", "Name", uniqueEmail("x"));
        assertThat(unknown.status()).isEqualTo(404);
        assertThat(unknown.code()).isEqualTo("company_not_found");

        var outdated = client().post("/api/companies/" + code + "/applications", Map.of(
            "displayName", "Old", "email", uniqueEmail("old"), "locale", "zh-CN", "policyVersion", "2000-01-01"));
        assertThat(outdated.status()).isEqualTo(409);
        assertThat(outdated.code()).isEqualTo("policy_outdated");

        var blank = apply(code, "   ", "not-an-email");
        assertThat(blank.status()).isEqualTo(400);
        assertThat(blank.code()).isEqualTo("validation_failed");
        assertThat(blank.json().path("fields").path("displayName").asString()).isEqualTo("required");
        assertThat(blank.json().path("fields").path("email").asString()).isEqualTo("invalid_email");

        // 真名最长 80 字，前后的空格不算
        assertThat(apply(code, "  " + "a".repeat(80) + "  ", uniqueEmail("long")).status()).isEqualTo(202);
        var tooLong = apply(code, "a".repeat(81), uniqueEmail("toolong"));
        assertThat(tooLong.status()).isEqualTo(400);
        assertThat(tooLong.json().path("fields").path("displayName").asString()).isEqualTo("length");

        // 真名里不能有换行、制表符这些控制字符和分行符（会写进邮件）
        for (var bad : new String[] {"Hong\nMing", "Hong\tMing", "Hong\u2028Ming", "Hong\u2029Ming", "Hong\0Ming"}) {
            var res = apply(code, bad, uniqueEmail("ctrl"));
            assertThat(res.status()).as(res.body()).isEqualTo(400);
            assertThat(res.code()).isEqualTo("validation_failed");
        }
        // NEL（U+0085）也是控制字符；U+202E 会让后面的字倒过来显示
        for (var bad : new String[] {"Hong" + (char) 0x85 + "Ming", "Hong" + (char) 0x202E + "Ming"}) {
            var res = apply(code, bad, uniqueEmail("ctrl"));
            assertThat(res.status()).as(res.body()).isEqualTo(400);
            assertThat(res.code()).isEqualTo("validation_failed");
        }
    }

    @Test
    void applyingIsRateLimitedPerIp() {
        var code = newCompanyCode();
        accounts.company(code);
        var client = client();
        for (int i = 0; i < 30; i++) {
            var res = client.post("/api/companies/" + code + "/applications", body("Spam", uniqueEmail("spam")));
            assertThat(res.status()).isEqualTo(202);
        }

        var limited = client.post("/api/companies/" + code + "/applications", body("Spam", uniqueEmail("spam")));

        assertThat(limited.status()).isEqualTo(429);
        assertThat(limited.code()).isEqualTo("too_many_attempts");
    }

    @Test
    void oldRegistrationIsGone() {
        var email = uniqueEmail("old");

        var register = client().post("/api/auth/register", Map.of(
            "email", email, "password", PASSWORD, "displayName", "Old", "policyVersion", policyVersion,
            "locale", "zh-CN"));
        var verify = client().post("/api/auth/verify-email", Map.of("token", "abcdefghijklmnop"));
        var resend = client().post("/api/auth/resend-verification", Map.of("email", email));

        assertThat(register.status() / 100).as(register.body()).isNotEqualTo(2);
        assertThat(verify.status() / 100).as(verify.body()).isNotEqualTo(2);
        assertThat(resend.status() / 100).as(resend.body()).isNotEqualTo(2);
        var count = jdbc.sql("SELECT count(*) FROM users WHERE email = :e").param("e", email).query(Long.class).single();
        assertThat(count).isZero();
        assertThat(mail.to(email)).isEmpty();
    }

    @Test
    void pendingCannotLogIn() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var email = uniqueEmail("pending");
        assertThat(apply(code, "Pending", email).status()).isEqualTo(202);

        // 还没有密码
        var noPassword = client().post("/api/auth/login", Map.of("username", email, "password", PASSWORD));
        assertThat(noPassword.status()).isEqualTo(401);
        assertThat(noPassword.code()).isEqualTo("invalid_credentials");

        // 就算有了密码，等审核的账号也不能登录
        var hashOwner = uniqueEmail("hash");
        accounts.legacy(hashOwner, "Hash");
        jdbc.sql("""
                UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE email = :owner)
                WHERE company_id = :c AND email = :e
                """)
            .param("owner", hashOwner).param("c", companyId).param("e", email).update();
        var withPassword = client().post("/api/auth/login", Map.of("username", email, "password", PASSWORD));
        assertThat(withPassword.status()).isEqualTo(401);
        assertThat(withPassword.code()).isEqualTo("invalid_credentials");
        assertThat(withPassword.body()).isEqualTo(noPassword.body());
    }

    private ApiClient.Response apply(String code, String displayName, String email) {
        return client().post("/api/companies/" + code + "/applications", body(displayName, email));
    }

    private Map<String, Object> body(String displayName, String email) {
        var body = new HashMap<String, Object>();
        body.put("displayName", displayName);
        body.put("email", email);
        body.put("locale", "en");
        body.put("policyVersion", policyVersion);
        return body;
    }

    private long rows(UUID companyId, String email) {
        return jdbc.sql("SELECT count(*) FROM users WHERE company_id = :c AND email = :e")
            .param("c", companyId).param("e", email.toLowerCase(Locale.ROOT)).query(Long.class).single();
    }

    /** 不重复的公司 ID，符合 ^[a-z0-9][a-z0-9-]{1,19}$。 */
    private static String newCompanyCode() {
        return "acme-" + UUID.randomUUID().toString().substring(0, 8);
    }
}
