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
 * 登录：所有人都在 kunzz，用邮箱登录（大小写、前后空格不算）；以前的「用户名@公司ID」不能用了；
 * 不能用的账号（等审核、被拒、停用、没设密码、别的公司的）一律只说邮箱或密码不对；
 * /api/me 不再有用户名和公司ID；忘记密码也按邮箱找。
 * 数据库是所有测试共用的：每个用例用不重复的邮箱。
 */
class LoginFlowTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Autowired
    PasswordEncoder encoder;

    @Autowired
    StringRedisTemplate redis;

    @Test
    void emailLoginIgnoresCaseAndSpaces() {
        var email = uniqueEmail("ann");
        accounts.employee(email, "Ann");

        var client = client();
        var login = login(client, "  " + email.toUpperCase().replace("EXAMPLE.TEST", "Example.TEST") + " ", PASSWORD);

        assertThat(login.status()).as(login.body()).isEqualTo(200);
        var me = client.get("/api/me").json();
        assertThat(me.path("email").asString()).isEqualTo(email);
        assertThat(me.has("username")).isFalse();
        assertThat(me.has("companyCode")).isFalse();
        assertThat(me.has("mustChangePassword")).isFalse();
        assertThat(me.path("companyName").asString()).isEqualTo(TestAccounts.KUNZZ_NAME);
        assertThat(me.path("role").asString()).isEqualTo("employee");
        // 登录接口直接返回的也是同一份
        assertThat(login.json().path("email").asString()).isEqualTo(email);
        assertThat(login.json().has("username")).isFalse();
    }

    @Test
    void superadminShowsInMe() {
        var email = uniqueEmail("boss");
        var id = accounts.employee(email, "Boss");
        accounts.makeSuperadmin(id);

        accounts.makePlatformAdmin(id);

        var me = signedIn(email).get("/api/me").json();

        assertThat(me.path("role").asString()).isEqualTo("superadmin");
        assertThat(me.path("companyName").asString()).isEqualTo(TestAccounts.KUNZZ_NAME);
        // 只有一种管理员，不再有「平台管理员」
        assertThat(me.has("platformAdmin")).isFalse();
    }

    /** 平台后台的接口全删了：以前的平台管理员调也是 404。 */
    @Test
    void platformApiIsGone() {
        var email = uniqueEmail("former");
        var id = accounts.employee(email, "Former Platform Admin");
        accounts.makeSuperadmin(id);
        accounts.makePlatformAdmin(id);
        var client = signedIn(email);

        assertThat(client.get("/api/platform/companies").status()).isEqualTo(404);
        assertThat(client.post("/api/platform/companies", Map.of("code", "acme")).status()).isEqualTo(404);
    }

    @Test
    void oldUsernameLoginIsGone() {
        var email = uniqueEmail("hms");
        var id = accounts.employee(email, "Hong Ming Soon");
        jdbc.sql("UPDATE users SET username = 'hms' WHERE id = :id").param("id", id).update();

        var byUsername = login(client(), "hms@kunzz", PASSWORD);

        assertThat(byUsername.status()).isEqualTo(401);
        assertThat(byUsername.code()).isEqualTo("invalid_credentials");
        assertThat(login(client(), email, PASSWORD).status()).isEqualTo(200);
    }

    @Test
    void pendingRejectedDisabledAndNoPasswordAllGet401() {
        var hash = encoder.encode(PASSWORD);
        var pending = uniqueEmail("pending");
        assertThat(apply(pending).status()).isEqualTo(202);
        jdbc.sql("UPDATE users SET password_hash = :h WHERE email = :e AND status = 'pending'")
            .param("h", hash).param("e", pending).update();
        var rejected = uniqueEmail("rejected");
        var rejectedId = accounts.employee(rejected, "Rejected");
        jdbc.sql("UPDATE users SET status = 'rejected' WHERE id = :id").param("id", rejectedId).update();
        var disabled = uniqueEmail("disabled");
        var disabledId = accounts.employee(disabled, "Disabled");
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", disabledId).update();
        var noPassword = uniqueEmail("nopassword");
        var noPasswordId = accounts.employee(noPassword, "No Password");
        jdbc.sql("UPDATE users SET password_hash = NULL WHERE id = :id").param("id", noPasswordId).update();
        var wrongPassword = login(client(), uniqueEmail("nobody"), "wrong-password-1");

        for (var email : new String[] {pending, rejected, disabled, noPassword}) {
            var response = login(client(), email, email.equals(noPassword) ? "whatever-password" : PASSWORD);
            assertThat(response.status()).as(email).isEqualTo(401);
            assertThat(response.code()).as(email).isEqualTo("invalid_credentials");
            assertThat(response.body()).as(email).isEqualTo(wrongPassword.body());
        }

        // 照样计入失败次数：同一个邮箱 5 次之后第 6 次被锁（大小写、空格不同也算同一个）。上面已经失败 1 次，再来 4 次
        var attacker = client();
        for (int i = 0; i < 4; i++) {
            assertThat(login(attacker, " " + disabled.toUpperCase() + " ", PASSWORD).status()).isEqualTo(401);
        }
        var locked = login(attacker, disabled, PASSWORD);
        assertThat(locked.status()).isEqualTo(429);
        assertThat(locked.code()).isEqualTo("too_many_attempts");
    }

    @Test
    void otherCompanyAccountsCannotSignIn() {
        var email = uniqueEmail("elsewhere");
        accounts.elsewhere("x" + UUID.randomUUID().toString().substring(0, 8), email, "Somewhere Else");

        var response = login(client(), email, PASSWORD);

        assertThat(response.status()).isEqualTo(401);
        assertThat(response.code()).isEqualTo("invalid_credentials");
    }

    @Test
    void sameEmailInAnotherCompanyDoesNotGetInTheWay() {
        var email = uniqueEmail("twice");
        var kunzzId = accounts.employee(email, "In Kunzz");
        var otherId = accounts.elsewhere("x" + UUID.randomUUID().toString().substring(0, 8), email, "Other");
        jdbc.sql("UPDATE users SET password_hash = :h WHERE id = :id")
            .param("h", encoder.encode("password-of-other-1")).param("id", otherId).update();

        var client = client();
        assertThat(login(client, email, PASSWORD).status()).isEqualTo(200);
        assertThat(client.get("/api/me").json().path("id").asString()).isEqualTo(kunzzId.toString());
        assertThat(login(client(), email, "password-of-other-1").status()).isEqualTo(401);

        // 忘记密码的链接是给 kunzz 的账号的
        mail.clear();
        assertThat(forgot(email).status()).isEqualTo(202);
        assertThat(mail.to(email)).hasSize(1);
        var reset = client().post("/api/auth/password/reset", Map.of("token", mail.lastToken(email),
            "password", "Brand-new-password"));
        assertThat(reset.status()).isEqualTo(204);
        var after = client();
        assertThat(login(after, email, "Brand-new-password").status()).isEqualTo(200);
        assertThat(after.get("/api/me").json().path("id").asString()).isEqualTo(kunzzId.toString());
    }

    @Test
    void lastSignInIsRecorded() {
        var email = uniqueEmail("recorded");
        var id = accounts.employee(email, "Recorded");
        assertThat(signedInAt(id)).isFalse();

        signedIn(email);

        assertThat(signedInAt(id)).isTrue();
    }

    @Test
    void forgotPasswordByEmail() {
        var email = uniqueEmail("ann");
        accounts.employee(email, "Ann");
        var fresh = uniqueEmail("fresh");
        var freshId = accounts.employee(fresh, "No Password");
        jdbc.sql("UPDATE users SET password_hash = NULL WHERE id = :id").param("id", freshId).update();

        var sent = forgot("  " + email.toUpperCase() + "  ");
        assertThat(sent.status()).isEqualTo(202);
        assertThat(mail.last(email).text()).contains("/reset-password?token=");

        // 还没设过密码的人也能自己补一封设密码链接
        assertThat(forgot(fresh).status()).isEqualTo(202);
        assertThat(mail.last(fresh).text()).contains("/set-password?token=");

        var nobody = uniqueEmail("nobody");
        assertThat(forgot(nobody).status()).isEqualTo(202);
        assertThat(mail.to(nobody)).isEmpty();
    }

    @Test
    void forgotPasswordSkipsAccountsThatCannotSignIn() {
        var disabled = uniqueEmail("disabled");
        var disabledId = accounts.employee(disabled, "Disabled");
        jdbc.sql("UPDATE users SET status = 'disabled', password_hash = NULL WHERE id = :id")
            .param("id", disabledId).update();
        var elsewhere = uniqueEmail("elsewhere");
        accounts.elsewhere("x" + UUID.randomUUID().toString().substring(0, 8), elsewhere, "Elsewhere");
        var pending = uniqueEmail("pending");
        assertThat(apply(pending).status()).isEqualTo(202);

        // 停用的就算还没设过密码，也不发设密码链接，回答和找不到一样，免得看出账号状态
        assertThat(forgot(disabled).status()).isEqualTo(202);
        assertThat(forgot(elsewhere).status()).isEqualTo(202);
        assertThat(forgot(pending).status()).isEqualTo(202);

        assertThat(mail.to(disabled)).isEmpty();
        assertThat(mail.to(elsewhere)).isEmpty();
        assertThat(mail.to(pending)).isEmpty();
    }

    @Test
    void resetLinkClearsTempPasswordStateSetAfterItWasSent() {
        var email = uniqueEmail("reset");
        var id = accounts.employee(email, "Reset");
        assertThat(forgot(email).status()).isEqualTo(202);
        var token = mail.lastToken(email);
        // 老数据里还留着临时密码那套状态（上线前发的）
        jdbc.sql("""
                UPDATE users SET must_change_password = true, temp_password_expires_at = now() + interval '72 hours'
                WHERE id = :id
                """)
            .param("id", id).update();

        var reset = client().post("/api/auth/password/reset", Map.of("token", token, "password", "My-own-password-1"));

        assertThat(reset.status()).isEqualTo(204);
        var state = jdbc.sql("""
                SELECT must_change_password OR temp_password_expires_at IS NOT NULL FROM users WHERE id = :id
                """)
            .param("id", id).query(Boolean.class).single();
        assertThat(state).isFalse();
        assertThat(login(client(), email, "My-own-password-1").status()).isEqualTo(200);
    }

    @Test
    void forgotPasswordDoesNotUseUpTheRecipientMailBucket() {
        var email = uniqueEmail("victim");
        accounts.employee(email, "Victim");
        var attacker = client();

        for (int i = 0; i < 5; i++) {
            assertThat(attacker.post("/api/auth/password/forgot", Map.of("email", email)).status()).isEqualTo(202);
        }

        // 管理员发给这个人的邮件按收件人邮箱限流（mail:email:），忘记密码不能把它占满
        assertThat(redis.hasKey("chat:limit:mail:email:" + Tokens.sha256(email))).isFalse();
        assertThat(redis.hasKey("chat:limit:mail:forgot:" + Tokens.sha256(email))).isTrue();
        // 忘记密码自己的桶照样限流
        assertThat(attacker.post("/api/auth/password/forgot", Map.of("email", " " + email.toUpperCase())).status())
            .isEqualTo(429);
    }

    @Test
    void overlongEmailIsAValidationError() {
        var tooLong = "a".repeat(250) + "@x.test";

        assertThat(login(client(), tooLong, PASSWORD).status()).isEqualTo(400);
        assertThat(forgot(tooLong).status()).isEqualTo(400);
    }

    @Test
    void oldUsernameFieldIsAValidationError() {
        var email = uniqueEmail("field");
        accounts.employee(email, "Old Field");

        var response = client().post("/api/auth/login", Map.of("username", email, "password", PASSWORD));

        assertThat(response.status()).isEqualTo(400);
        assertThat(response.code()).isEqualTo("validation_failed");
    }

    @Test
    void overlongPasswordIsAValidationErrorNotAFailedLogin() {
        var email = uniqueEmail("long");
        accounts.employee(email, "Long Password");

        // 129 个字：在算 Argon2 之前就 400，不算一次登录失败
        var response = login(client(), email, "p".repeat(129));

        assertThat(response.status()).as(response.body()).isEqualTo(400);
        assertThat(response.code()).isEqualTo("validation_failed");
        assertThat(login(client(), email, PASSWORD).status()).isEqualTo(200);
    }

    private ApiClient.Response login(ApiClient client, String email, String password) {
        return client.post("/api/auth/login", Map.of("email", email, "password", password));
    }

    private ApiClient.Response forgot(String email) {
        return client().post("/api/auth/password/forgot", Map.of("email", email));
    }

    private ApiClient.Response apply(String email) {
        return client().post("/api/applications", Map.of(
            "displayName", "Applicant", "email", email, "locale", "en", "policyVersion", policyVersion));
    }

    /** 有没有记下最后登录时间。 */
    private boolean signedInAt(UUID id) {
        return jdbc.sql("SELECT last_sign_in_at IS NOT NULL FROM users WHERE id = :id").param("id", id)
            .query(Boolean.class).single();
    }
}
