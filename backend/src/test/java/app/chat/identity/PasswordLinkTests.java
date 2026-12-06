package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.shared.security.Tokens;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 设密码链接（代替临时密码）：批准、管理员「发链接」、忘记密码都可能发；打开（check）不消耗，提交（set）才消耗，
 * 提交后直接登录、别的设备退出；72 小时有效，只能用一次，新发一个旧的作废；停用的账号用不了。
 * 数据库是所有测试共用的，大家都在 kunzz：每个用例用不重复的邮箱。
 */
@ExtendWith(OutputCaptureExtension.class)
class PasswordLinkTests extends IntegrationTest {

    private static final String NEW_PASSWORD = "My-own-password-1";

    @Autowired
    JdbcClient jdbc;

    /** 批准出来的新人：id、邮箱（也是登录用的）。 */
    record Newcomer(UUID id, String email) {
    }

    @Test
    void approvalMailsASetPasswordLink() {
        var admin = superadmin();
        var person = approved(admin, "Link Person");

        assertThat(mail.to(person.email())).hasSize(1);
        var text = mail.last(person.email()).text();
        assertThat(text).contains("/set-password?token=").doesNotContain("临时密码").doesNotContain("Temporary password");
        assertThat(hasPassword(person.id())).isFalse();
        // 没有密码的人还不能登录
        assertThat(login(client(), person.email(), PASSWORD).status()).isEqualTo(401);
    }

    @Test
    void checkDoesNotConsume() {
        var person = approved(superadmin(), "Check Twice");
        var token = mail.setPasswordToken(person.email());

        var first = client().post("/api/auth/password/set/check", Map.of("token", token));
        var second = client().post("/api/auth/password/set/check", Map.of("token", token));

        assertThat(first.status()).as(first.body()).isEqualTo(200);
        assertThat(first.json().path("displayName").asString()).isEqualTo("Check Twice");
        assertThat(second.status()).isEqualTo(200);
        assertThat(second.json().path("displayName").asString()).isEqualTo("Check Twice");
        var device = client();
        var set = device.post("/api/auth/password/set", Map.of("token", token, "password", NEW_PASSWORD));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(set.json().path("id").asString()).isEqualTo(person.id().toString());
        assertThat(set.json().has("mustChangePassword")).isFalse();
        assertThat(device.get("/api/me").status()).isEqualTo(200);
        assertThat(login(client(), person.email(), NEW_PASSWORD).status()).isEqualTo(200);
    }

    @Test
    void setSignsInAndEndsOtherSessions() {
        var email = uniqueEmail("u");
        var id = accounts.employee(email, "Has Password");
        var a = signedIn(email);
        var token = issueSetPasswordLink(id);

        var b = client();
        var set = b.post("/api/auth/password/set", Map.of("token", token, "password", NEW_PASSWORD));

        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(b.get("/api/me").status()).isEqualTo(200);
        assertThat(a.get("/api/me").status()).isEqualTo(401);
        assertThat(login(client(), email, PASSWORD).status()).isEqualTo(401);
    }

    @Test
    void linkWorksOnce() {
        var person = approved(superadmin(), "Only Once");
        var token = mail.setPasswordToken(person.email());

        var first = client().post("/api/auth/password/set", Map.of("token", token, "password", NEW_PASSWORD));
        var second = client().post("/api/auth/password/set", Map.of("token", token, "password", "Another-password-2"));

        assertThat(first.status()).as(first.body()).isEqualTo(200);
        assertThat(second.status()).isEqualTo(410);
        assertThat(second.code()).isEqualTo("token_invalid");
        assertThat(login(client(), person.email(), NEW_PASSWORD).status()).isEqualTo(200);
        var check = client().post("/api/auth/password/set/check", Map.of("token", token));
        assertThat(check.status()).isEqualTo(410);
    }

    @Test
    void expiredLinkIs410() {
        var person = approved(superadmin(), "Too Late");
        var token = mail.setPasswordToken(person.email());
        jdbc.sql("UPDATE user_tokens SET expires_at = now() - interval '1 minute' WHERE token_hash = :h")
            .param("h", Tokens.sha256(token)).update();

        var check = client().post("/api/auth/password/set/check", Map.of("token", token));
        var set = client().post("/api/auth/password/set", Map.of("token", token, "password", NEW_PASSWORD));

        assertThat(check.status()).isEqualTo(410);
        assertThat(check.code()).isEqualTo("token_invalid");
        assertThat(set.status()).isEqualTo(410);
        assertThat(set.code()).isEqualTo("token_invalid");
        assertThat(hasPassword(person.id())).isFalse();
    }

    @Test
    void disabledAccountLinkIs410() {
        var admin = superadmin();
        var person = approved(admin, "Stopped Early");
        var token = mail.setPasswordToken(person.email());
        assertThat(admin.post("/api/admin/employees/" + person.id() + "/disable", null).status()).isEqualTo(204);

        var check = client().post("/api/auth/password/set/check", Map.of("token", token));
        var device = client();
        var set = device.post("/api/auth/password/set", Map.of("token", token, "password", NEW_PASSWORD));

        assertThat(check.status()).isEqualTo(410);
        assertThat(check.code()).isEqualTo("token_invalid");
        assertThat(set.status()).isEqualTo(410);
        assertThat(set.code()).isEqualTo("token_invalid");
        assertThat(device.get("/api/me").status()).isEqualTo(401);
        assertThat(hasPassword(person.id())).isFalse();
    }

    /** 别的公司的账号（老数据）拿着设密码链接也进不来：打开和提交都 410，不设密码、不登录。 */
    @Test
    void accountInAnotherCompanyLinkIs410() {
        var email = uniqueEmail("outside");
        var id = accounts.elsewhere("x" + UUID.randomUUID().toString().substring(0, 8), email, "Outside");
        jdbc.sql("UPDATE users SET password_hash = NULL WHERE id = :id").param("id", id).update();
        var token = issueSetPasswordLink(id);

        var check = client().post("/api/auth/password/set/check", Map.of("token", token));
        var device = client();
        var set = device.post("/api/auth/password/set", Map.of("token", token, "password", NEW_PASSWORD));

        assertThat(check.status()).isEqualTo(410);
        assertThat(check.code()).isEqualTo("token_invalid");
        assertThat(set.status()).isEqualTo(410);
        assertThat(set.code()).isEqualTo("token_invalid");
        assertThat(device.get("/api/me").status()).isEqualTo(401);
        assertThat(hasPassword(id)).isFalse();
    }

    @Test
    void newLinkVoidsOld() {
        var admin = superadmin();
        var person = approved(admin, "Two Links");
        mail.clear();

        var first = admin.post("/api/admin/employees/" + person.id() + "/send-password-link", null);
        var oldToken = mail.setPasswordToken(person.email());
        var second = admin.post("/api/admin/employees/" + person.id() + "/send-password-link", null);
        var newToken = mail.setPasswordToken(person.email());

        assertThat(first.status()).as(first.body()).isEqualTo(200);
        assertThat(first.json().path("mailSent").asBoolean()).isTrue();
        assertThat(second.json().path("mailSent").asBoolean()).isTrue();
        assertThat(newToken).isNotEqualTo(oldToken);
        var old = client().post("/api/auth/password/set/check", Map.of("token", oldToken));
        assertThat(old.status()).isEqualTo(410);
        assertThat(old.code()).isEqualTo("token_invalid");
        var set = client().post("/api/auth/password/set", Map.of("token", newToken, "password", NEW_PASSWORD));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
    }

    /** 密码至少 6 个字符，要有大写和小写字母；不符合的 400，链接也没被用掉。 */
    @Test
    void weakPasswordIs400() {
        var person = approved(superadmin(), "Short Password");
        var token = mail.setPasswordToken(person.email());

        var shortOne = client().post("/api/auth/password/set", Map.of("token", token, "password", "Abcde"));
        assertThat(shortOne.status()).isEqualTo(400);
        assertThat(shortOne.code()).isEqualTo("validation_failed");
        assertThat(shortOne.json().path("fields").path("password").asString()).isEqualTo("length");

        for (var noMixedCase : new String[] {"abcdef", "ABCDEF", "123456", "abc123"}) {
            var weak = client().post("/api/auth/password/set", Map.of("token", token, "password", noMixedCase));
            assertThat(weak.status()).as(noMixedCase).isEqualTo(400);
            assertThat(weak.json().path("fields").path("password").asString()).as(noMixedCase).isEqualTo("invalid");
        }

        var ok = client().post("/api/auth/password/set", Map.of("token", token, "password", "Abcdef"));
        assertThat(ok.status()).as(ok.body()).isEqualTo(200);
    }

    /** 批准时的链接过期了：自己填邮箱点忘记密码，就能补一封设密码链接。 */
    @Test
    void forgotPasswordForAccountWithoutPassword() {
        var person = approved(superadmin(), "No Password Yet");
        mail.clear();

        var forgot = client().post("/api/auth/password/forgot", Map.of("email", person.email()));

        assertThat(forgot.status()).as(forgot.body()).isEqualTo(202);
        assertThat(mail.last(person.email()).text()).contains("/set-password?token=");
        var token = mail.setPasswordToken(person.email());
        var row = tokenRow(token);
        assertThat(row.get("purpose")).isEqualTo("set_password");
        assertThat((Instant) row.get("expires"))
            .isBetween(Instant.now().plus(Duration.ofHours(71)), Instant.now().plus(Duration.ofHours(73)));
        var set = client().post("/api/auth/password/set", Map.of("token", token, "password", NEW_PASSWORD));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
    }

    @Test
    void forgotPasswordForAccountWithPassword() {
        var email = uniqueEmail("u");
        accounts.employee(email, "Has Password");

        var forgot = client().post("/api/auth/password/forgot", Map.of("email", email));

        assertThat(forgot.status()).isEqualTo(202);
        var text = mail.last(email).text();
        assertThat(text).contains("/reset-password?token=").doesNotContain("/set-password?token=");
        var row = tokenRow(mail.lastToken(email));
        assertThat(row.get("purpose")).isEqualTo("reset_password");
        assertThat((Instant) row.get("expires")).isBefore(Instant.now().plus(Duration.ofMinutes(61)));
    }

    @Test
    void tokenNotLogged(CapturedOutput output) {
        var person = approved(superadmin(), "Quiet Logs");
        var token = mail.setPasswordToken(person.email());

        client().post("/api/auth/password/set/check", Map.of("token", token));
        var set = client().post("/api/auth/password/set", Map.of("token", token, "password", NEW_PASSWORD));

        assertThat(set.status()).isEqualTo(200);
        assertThat(output.getAll()).doesNotContain(token).doesNotContain(person.email());
    }

    @Test
    void resetLinkOfADisabledAccountIsGone() {
        var email = uniqueEmail("reset-off");
        var id = accounts.employee(email, "Reset Off");
        assertThat(client().post("/api/auth/password/forgot", Map.of("email", email)).status()).isLessThan(300);
        var token = mail.lastToken(email);
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", id).update();

        var reset = client().post("/api/auth/password/reset", Map.of("token", token, "password", NEW_PASSWORD));

        assertThat(reset.status()).isEqualTo(410);
    }

    /** 成功打开、成功提交不占每个 IP 每小时 30 次失败的名额：很多人从同一个出口 IP 设密码也不会互相挤掉。 */
    @Test
    void successfulChecksAndSetsDoNotUseUpTheLimit() {
        var admin = superadmin();
        var person = approved(admin, "Many Opens");
        var token = mail.setPasswordToken(person.email());
        var device = client();
        for (int i = 0; i < 35; i++) {
            var res = device.post("/api/auth/password/set/check", Map.of("token", token));
            assertThat(res.status()).as("check %d: %s", i, res.body()).isEqualTo(200);
        }
        var set = device.post("/api/auth/password/set", Map.of("token", token, "password", NEW_PASSWORD));
        assertThat(set.status()).as(set.body()).isEqualTo(200);

        // 再来几个人，同一个 IP，每人开一次、提交一次，都不受影响
        for (int i = 0; i < 12; i++) {
            var other = approved(admin, "Same Office " + i);
            var otherToken = mail.setPasswordToken(other.email());
            assertThat(device.post("/api/auth/password/set/check", Map.of("token", otherToken)).status()).isEqualTo(200);
            var otherSet = client().post("/api/auth/password/set", Map.of("token", otherToken, "password", NEW_PASSWORD));
            assertThat(otherSet.status()).as(otherSet.body()).isEqualTo(200);
        }
    }

    @Test
    void linkAttemptsAreRateLimitedPerIp() {
        var device = client();
        for (int i = 0; i < 30; i++) {
            var res = device.post("/api/auth/password/set/check", Map.of("token", "made-up-" + i));
            assertThat(res.status()).as("attempt %d: %s", i, res.body()).isEqualTo(410);
        }

        var limited = device.post("/api/auth/password/set/check", Map.of("token", "made-up-31"));

        assertThat(limited.status()).isEqualTo(429);
        assertThat(limited.code()).isEqualTo("too_many_attempts");
        // 提交（失败）也算在同一个桶里，而且超了以后先答 429，不看令牌
        var set = client().post("/api/auth/password/set", Map.of("token", "made-up-32", "password", NEW_PASSWORD));
        assertThat(set.status()).isEqualTo(429);
    }

    // ---- 工具 ----

    private ApiClient superadmin() {
        var email = uniqueEmail("admin");
        var id = accounts.employee(email, "Admin " + email);
        accounts.makeSuperadmin(id);
        return signedIn(email);
    }

    /** 申请、批准，返回新人。批准邮件里是设密码链接。 */
    private Newcomer approved(ApiClient admin, String displayName) {
        var email = uniqueEmail("new");
        var body = new HashMap<String, Object>();
        body.put("displayName", displayName);
        body.put("email", email);
        body.put("locale", "zh-CN");
        body.put("policyVersion", policyVersion);
        var applied = client().post("/api/applications", body);
        assertThat(applied.status()).as(applied.body()).isEqualTo(202);
        String id = null;
        for (var item : admin.get("/api/admin/applications").json()) {
            if (item.path("email").asString().equals(email)) {
                id = item.path("id").asString();
            }
        }
        assertThat(id).as("application of %s", email).isNotNull();
        var res = admin.post("/api/admin/applications/" + id + "/approve", null);
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return new Newcomer(UUID.fromString(id), email);
    }

    /** 直接在库里给这个人发一个设密码链接（和 UserTokenRepository.issue 一样只存哈希），返回明文。 */
    private String issueSetPasswordLink(UUID userId) {
        var token = "test-set-" + UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO user_tokens (id, user_id, purpose, token_hash, expires_at)
                VALUES (:id, :user, 'set_password', :hash, now() + interval '72 hours')
                """)
            .param("id", UUID.randomUUID()).param("user", userId).param("hash", Tokens.sha256(token))
            .update();
        return token;
    }

    private Map<String, Object> tokenRow(String token) {
        return jdbc.sql("SELECT purpose, expires_at FROM user_tokens WHERE token_hash = :h")
            .param("h", Tokens.sha256(token))
            .query((rs, n) -> Map.<String, Object>of(
                "purpose", rs.getString("purpose"),
                "expires", rs.getObject("expires_at", OffsetDateTime.class).toInstant()))
            .single();
    }

    private boolean hasPassword(UUID id) {
        return jdbc.sql("SELECT password_hash IS NOT NULL FROM users WHERE id = :id").param("id", id)
            .query(Boolean.class).single();
    }

    private static ApiClient.Response login(ApiClient client, String email, String password) {
        return client.post("/api/auth/login", Map.of("email", email, "password", password));
    }
}
