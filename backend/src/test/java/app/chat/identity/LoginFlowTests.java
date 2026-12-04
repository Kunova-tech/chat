package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.shared.security.Tokens;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.TestAccounts;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;

/**
 * 登录：用「用户名@公司ID」登录，老账号还能用邮箱；不能用的账号一律只说用户名或密码不对；
 * 临时密码过期；/api/me 的公司和角色字段；忘记密码按同样的规则找账号。
 * 数据库是所有测试共用的：除了第一个用例的 hms@kunzz，其他都用新公司或随机用户名。
 */
class LoginFlowTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Autowired
    PasswordEncoder encoder;

    @Autowired
    StringRedisTemplate redis;

    @Test
    void usernameLoginIsCaseInsensitive() {
        accounts.employee("kunzz", "hms", uniqueEmail("hms"), "Hong Ming Soon");

        var client = client();
        var login = login(client, "  HMS@Kunzz ", PASSWORD);

        assertThat(login.status()).as(login.body()).isEqualTo(200);
        var me = client.get("/api/me").json();
        assertThat(me.path("username").asString()).isEqualTo("hms@kunzz");
        assertThat(me.path("companyName").asString()).isEqualTo(TestAccounts.KUNZZ_NAME);
        assertThat(me.path("companyCode").asString()).isEqualTo("kunzz");
        assertThat(me.path("role").asString()).isEqualTo("employee");
        assertThat(me.path("mustChangePassword").asBoolean()).isFalse();
        assertThat(me.path("platformAdmin").asBoolean()).isFalse();
        // 登录接口直接返回的也是同一份
        assertThat(login.json().path("username").asString()).isEqualTo("hms@kunzz");
    }

    @Test
    void superadminAndPlatformAdminShowInMe() {
        var code = newCompanyCode();
        var username = newUsername();
        var id = accounts.employee(code, username, uniqueEmail(username), "Boss");
        accounts.makeSuperadmin(id);
        accounts.makePlatformAdmin(id);

        var me = signedIn(username + "@" + code).get("/api/me").json();

        assertThat(me.path("role").asString()).isEqualTo("superadmin");
        assertThat(me.path("platformAdmin").asBoolean()).isTrue();
        assertThat(me.path("companyName").asString()).isEqualTo(code);
        assertThat(me.path("companyCode").asString()).isEqualTo(code);
    }

    @Test
    void sameUsernameInTwoCompanies() {
        var a = newCompanyCode();
        var b = newCompanyCode();
        accounts.employee(a, "hms", uniqueEmail("hms-a"), "HMS A");
        var bId = accounts.employee(b, "hms", uniqueEmail("hms-b"), "HMS B");
        jdbc.sql("UPDATE users SET password_hash = :h WHERE id = :id")
            .param("h", encoder.encode("password-of-b-1")).param("id", bId).update();

        var clientA = client();
        var clientB = client();
        assertThat(login(clientA, "hms@" + a, PASSWORD).status()).isEqualTo(200);
        assertThat(login(client(), "hms@" + b, PASSWORD).status()).isEqualTo(401);
        assertThat(login(clientB, "hms@" + b, "password-of-b-1").status()).isEqualTo(200);

        var idA = clientA.get("/api/me").json().path("id").asString();
        var idB = clientB.get("/api/me").json().path("id").asString();
        assertThat(idA).isNotEqualTo(idB);
        assertThat(idB).isEqualTo(bId.toString());
    }

    @Test
    void legacyEmailLoginStillWorks() {
        var email = uniqueEmail("legacy");
        var client = signedUp(email, "Legacy");

        var me = client.get("/api/me").json();

        assertThat(me.path("email").asString()).isEqualTo(email);
        assertThat(me.path("username").isNull()).isTrue();
        assertThat(me.path("companyName").asString()).isEqualTo(TestAccounts.KUNZZ_NAME);
        assertThat(me.path("role").asString()).isEqualTo("employee");
    }

    @Test
    void emailOfUsernameAccountIsRejected() {
        var inKunzz = newUsername();
        var kunzzEmail = uniqueEmail(inKunzz);
        accounts.employee("kunzz", inKunzz, kunzzEmail, "Has Username");
        var code = newCompanyCode();
        var elsewhere = newUsername();
        var otherEmail = uniqueEmail(elsewhere);
        accounts.employee(code, elsewhere, otherEmail, "Other Company");

        var byKunzzEmail = login(client(), kunzzEmail, PASSWORD);
        var byOtherEmail = login(client(), otherEmail, PASSWORD);

        assertThat(byKunzzEmail.status()).isEqualTo(401);
        assertThat(byKunzzEmail.code()).isEqualTo("invalid_credentials");
        assertThat(byOtherEmail.status()).isEqualTo(401);
        assertThat(byOtherEmail.code()).isEqualTo("invalid_credentials");
        assertThat(login(client(), inKunzz + "@kunzz", PASSWORD).status()).isEqualTo(200);
    }

    @Test
    void disabledAndDisabledCompanyLookTheSame() {
        var code = newCompanyCode();
        var disabled = newUsername();
        var disabledId = accounts.employee(code, disabled, uniqueEmail(disabled), "Disabled");
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", disabledId).update();
        var rejected = newUsername();
        var rejectedId = accounts.employee(code, rejected, uniqueEmail(rejected), "Rejected");
        jdbc.sql("UPDATE users SET status = 'rejected' WHERE id = :id").param("id", rejectedId).update();
        var stoppedCode = newCompanyCode();
        var inStopped = newUsername();
        accounts.employee(stoppedCode, inStopped, uniqueEmail(inStopped), "Stopped");
        jdbc.sql("UPDATE companies SET disabled_at = now() WHERE code = :c").param("c", stoppedCode).update();
        var wrongPassword = login(client(), newUsername() + "@" + code, "wrong-password-1");

        for (var login : new String[] {disabled + "@" + code, rejected + "@" + code, inStopped + "@" + stoppedCode}) {
            var response = login(client(), login, PASSWORD);
            assertThat(response.status()).as(login).isEqualTo(401);
            assertThat(response.code()).as(login).isEqualTo("invalid_credentials");
            assertThat(response.body()).as(login).isEqualTo(wrongPassword.body());
        }

        // 计入失败次数：同一个登录名 5 次之后第 6 次被锁（大小写、空格不同也算同一个）。上面已经失败 1 次，再来 4 次
        var attacker = client();
        for (int i = 0; i < 4; i++) {
            assertThat(login(attacker, " " + disabled.toUpperCase() + "@" + code + " ", PASSWORD).status()).isEqualTo(401);
        }
        assertThat(login(attacker, disabled + "@" + code, PASSWORD).status()).isEqualTo(429);
    }

    @Test
    void expiredTempPassword() {
        var code = newCompanyCode();
        var username = newUsername();
        var id = accounts.employee(code, username, uniqueEmail(username), "Temp");
        jdbc.sql("""
                UPDATE users SET must_change_password = true, temp_password_expires_at = now() - interval '1 hour'
                WHERE id = :id
                """)
            .param("id", id).update();
        var login = username + "@" + code;

        var expired = login(client(), login, PASSWORD);
        assertThat(expired.status()).isEqualTo(401);
        assertThat(expired.code()).isEqualTo("temp_password_expired");

        var wrong = login(client(), login, "wrong-password-1");
        assertThat(wrong.status()).isEqualTo(401);
        assertThat(wrong.code()).isEqualTo("invalid_credentials");

        // 过期不算失败：多试几次也不会被锁
        for (int i = 0; i < 6; i++) {
            assertThat(login(client(), login, PASSWORD).code()).isEqualTo("temp_password_expired");
        }
        assertThat(signedInAt(id)).isFalse();
    }

    @Test
    void tempPasswordWithoutExpiryCountsAsExpired() {
        var code = newCompanyCode();
        var username = newUsername();
        var id = accounts.employee(code, username, uniqueEmail(username), "Temp");
        jdbc.sql("UPDATE users SET must_change_password = true, temp_password_expires_at = NULL WHERE id = :id")
            .param("id", id).update();

        var response = login(client(), username + "@" + code, PASSWORD);

        assertThat(response.status()).isEqualTo(401);
        assertThat(response.code()).isEqualTo("temp_password_expired");
        assertThat(signedInAt(id)).isFalse();
    }

    @Test
    void unexpiredTempPasswordSignsInAndMustChange() {
        var code = newCompanyCode();
        var username = newUsername();
        var id = accounts.employee(code, username, uniqueEmail(username), "Temp");
        jdbc.sql("""
                UPDATE users SET must_change_password = true, temp_password_expires_at = now() + interval '72 hours'
                WHERE id = :id
                """)
            .param("id", id).update();

        var client = client();
        var login = login(client, username + "@" + code, PASSWORD);

        assertThat(login.status()).as(login.body()).isEqualTo(200);
        assertThat(client.get("/api/me").json().path("mustChangePassword").asBoolean()).isTrue();
    }

    @Test
    void lastSignInIsRecorded() {
        var code = newCompanyCode();
        var username = newUsername();
        var id = accounts.employee(code, username, uniqueEmail(username), "Recorded");
        assertThat(signedInAt(id)).isFalse();

        signedIn(username + "@" + code);

        assertThat(signedInAt(id)).isTrue();
    }

    @Test
    void forgotPasswordByUsername() {
        var code = newCompanyCode();
        var username = newUsername();
        var email = uniqueEmail(username);
        accounts.employee(code, username, email, "Forgot");
        var temp = newUsername();
        var tempId = accounts.employee(code, temp, uniqueEmail(temp), "Temp");
        jdbc.sql("""
                UPDATE users SET must_change_password = true, temp_password_expires_at = now() + interval '72 hours'
                WHERE id = :id
                """)
            .param("id", tempId).update();

        var sent = forgot(" " + username.toUpperCase() + "@" + code);
        assertThat(sent.status()).isEqualTo(202);
        assertThat(mail.last(email).text()).contains("token=");

        var unchanged = forgot(temp + "@" + code);
        assertThat(unchanged.status()).isEqualTo(409);
        assertThat(unchanged.code()).isEqualTo("temp_password_unchanged");

        assertThat(forgot(newUsername() + "@" + code).status()).isEqualTo(202);
        assertThat(forgot(newUsername() + "@nosuchcompany").status()).isEqualTo(202);
    }

    @Test
    void forgotPasswordSkipsAccountsThatCannotSignIn() {
        var code = newCompanyCode();
        var disabled = newUsername();
        var disabledEmail = uniqueEmail(disabled);
        var disabledId = accounts.employee(code, disabled, disabledEmail, "Disabled");
        jdbc.sql("""
                UPDATE users SET status = 'disabled', must_change_password = true,
                    temp_password_expires_at = now() + interval '72 hours'
                WHERE id = :id
                """)
            .param("id", disabledId).update();
        var stoppedCode = newCompanyCode();
        var inStopped = newUsername();
        var stoppedEmail = uniqueEmail(inStopped);
        accounts.employee(stoppedCode, inStopped, stoppedEmail, "Stopped");
        jdbc.sql("UPDATE companies SET disabled_at = now() WHERE code = :c").param("c", stoppedCode).update();
        var pendingEmail = uniqueEmail("pending");
        assertThat(apply(code, pendingEmail).status()).isEqualTo(202);

        // 停用的就算还在用临时密码，也不说 409，免得看出账号状态
        assertThat(forgot(disabled + "@" + code).status()).isEqualTo(202);
        assertThat(forgot(inStopped + "@" + stoppedCode).status()).isEqualTo(202);
        assertThat(forgot(pendingEmail).status()).isEqualTo(202);

        assertThat(mail.to(disabledEmail)).isEmpty();
        assertThat(mail.to(stoppedEmail)).isEmpty();
        assertThat(mail.to(pendingEmail)).isEmpty();
    }

    @Test
    void legacyEmailStillWorksWhenSomeoneAppliesElsewhereWithIt() {
        var email = uniqueEmail("victim");
        accounts.legacy(email, "Victim");
        var code = newCompanyCode();
        accounts.company(code);
        // 任何人都能匿名拿受害人的邮箱去别的公司申请，库里就多了一行同邮箱的账号
        assertThat(apply(code, email).status()).isEqualTo(202);

        var login = login(client(), email, PASSWORD);
        assertThat(login.status()).as(login.body()).isEqualTo(200);

        var before = mail.to(email).size();
        assertThat(forgot(email).status()).isEqualTo(202);
        assertThat(mail.to(email)).hasSize(before + 1);
    }

    @Test
    void legacyEmailStillWorksWhenAnotherCompanyHasAnActiveAccountWithIt() {
        var email = uniqueEmail("twice");
        var legacyId = accounts.legacy(email, "Legacy");
        var code = newCompanyCode();
        var username = newUsername();
        var otherId = accounts.employee(code, username, email, "Other");

        var legacyClient = client();
        assertThat(login(legacyClient, email, PASSWORD).status()).isEqualTo(200);
        assertThat(legacyClient.get("/api/me").json().path("id").asString()).isEqualTo(legacyId.toString());
        var otherClient = client();
        assertThat(login(otherClient, username + "@" + code, PASSWORD).status()).isEqualTo(200);
        assertThat(otherClient.get("/api/me").json().path("id").asString()).isEqualTo(otherId.toString());

        var before = mail.to(email).size();
        assertThat(forgot(email).status()).isEqualTo(202);
        assertThat(mail.to(email)).hasSize(before + 1);
        // 重设链接是给 kunzz 的老账号的
        var token = mail.lastToken(email);
        assertThat(client().post("/api/auth/password/reset", Map.of("token", token, "password", "brand-new-password"))
            .status()).isEqualTo(204);
        assertThat(login(client(), email, "brand-new-password").status()).isEqualTo(200);
        assertThat(login(client(), username + "@" + code, PASSWORD).status()).isEqualTo(200);
    }

    @Test
    void resetLinkClearsTempPasswordStateSetAfterItWasSent() {
        var code = newCompanyCode();
        var username = newUsername();
        var email = uniqueEmail(username);
        var id = accounts.employee(code, username, email, "Reset");
        assertThat(forgot(username + "@" + code).status()).isEqualTo(202);
        var token = mail.lastToken(email);
        // 链接发出以后，管理员又给他重发了临时密码
        jdbc.sql("""
                UPDATE users SET must_change_password = true, temp_password_expires_at = now() + interval '72 hours'
                WHERE id = :id
                """)
            .param("id", id).update();

        var reset = client().post("/api/auth/password/reset", Map.of("token", token, "password", "my-own-password-1"));

        assertThat(reset.status()).isEqualTo(204);
        var state = jdbc.sql("""
                SELECT must_change_password OR temp_password_expires_at IS NOT NULL FROM users WHERE id = :id
                """)
            .param("id", id).query(Boolean.class).single();
        assertThat(state).isFalse();
        var client = client();
        assertThat(login(client, username + "@" + code, "my-own-password-1").status()).isEqualTo(200);
        assertThat(client.get("/api/me").json().path("mustChangePassword").asBoolean()).isFalse();
    }

    @Test
    void forgotPasswordDoesNotUseUpTheRecipientMailBucket() {
        var email = uniqueEmail("victim");
        accounts.legacy(email, "Victim");
        var attacker = client();

        for (int i = 0; i < 5; i++) {
            assertThat(attacker.post("/api/auth/password/forgot", Map.of("username", email)).status()).isEqualTo(202);
        }

        // 管理员发给这个人的邮件按收件人邮箱限流（mail:email:），忘记密码不能把它占满
        assertThat(redis.hasKey("chat:limit:mail:email:" + Tokens.sha256(email))).isFalse();
        assertThat(redis.hasKey("chat:limit:mail:forgot:" + Tokens.sha256(email))).isTrue();
        // 忘记密码自己的桶照样限流
        assertThat(attacker.post("/api/auth/password/forgot", Map.of("username", " " + email.toUpperCase())).status())
            .isEqualTo(429);
    }

    @Test
    void overlongLoginIsAValidationError() {
        var tooLong = "a".repeat(250) + "@kunzz";

        assertThat(login(client(), tooLong, PASSWORD).status()).isEqualTo(400);
        assertThat(forgot(tooLong).status()).isEqualTo(400);
    }

    @Test
    void overlongPasswordIsAValidationErrorNotAFailedLogin() {
        var code = newCompanyCode();
        var username = newUsername();
        accounts.employee(code, username, uniqueEmail(username), "Long Password");

        // 129 个字：在算 Argon2 之前就 400，不算一次登录失败
        var response = login(client(), username + "@" + code, "p".repeat(129));

        assertThat(response.status()).as(response.body()).isEqualTo(400);
        assertThat(response.code()).isEqualTo("validation_failed");
        assertThat(login(client(), username + "@" + code, PASSWORD).status()).isEqualTo(200);
    }

    private ApiClient.Response login(ApiClient client, String username, String password) {
        return client.post("/api/auth/login", Map.of("username", username, "password", password));
    }

    private ApiClient.Response forgot(String username) {
        return client().post("/api/auth/password/forgot", Map.of("username", username));
    }

    private ApiClient.Response apply(String code, String email) {
        return client().post("/api/companies/" + code + "/applications", Map.of(
            "displayName", "Applicant", "email", email, "locale", "en", "policyVersion", policyVersion));
    }

    /** 有没有记下最后登录时间。 */
    private boolean signedInAt(UUID id) {
        return jdbc.sql("SELECT last_sign_in_at IS NOT NULL FROM users WHERE id = :id").param("id", id)
            .query(Boolean.class).single();
    }

    /** 不重复的公司 ID，符合 ^[a-z0-9][a-z0-9-]{1,19}$。 */
    private static String newCompanyCode() {
        return "co-" + UUID.randomUUID().toString().substring(0, 8);
    }

    /** 不重复的用户名，符合 ^[a-z0-9]{2,20}$。 */
    private static String newUsername() {
        return "u" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
    }
}
