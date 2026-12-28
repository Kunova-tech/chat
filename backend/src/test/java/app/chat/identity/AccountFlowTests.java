package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.IntegrationTest;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 账号：登录、退出、找回密码，以及冲刺 1 的安全验收项。申请加入公司见 ApplicationFlowTests。 */
class AccountFlowTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Test
    void registerVerifyAndReadMe() {
        var email = uniqueEmail("ana");
        var client = signedUp(email, "Ana");

        var me = client.get("/api/me");
        assertThat(me.status()).isEqualTo(200);
        assertThat(me.json().path("email").asString()).isEqualTo(email);
        assertThat(me.json().path("displayName").asString()).isEqualTo("Ana");
        assertThat(me.json().path("policyAccepted").asBoolean()).isTrue();
    }

    @Test
    void emailIsCaseInsensitive() {
        var email = uniqueEmail("case");
        signedUp(email, "Case");

        var login = client().post("/api/auth/login", Map.of("email", email.toUpperCase(), "password", PASSWORD));
        assertThat(login.status()).isEqualTo(200);
    }

    @Test
    void passwordsAreStoredAsArgon2idAndTokensAsHashes() {
        var email = uniqueEmail("hash");
        signedUp(email, "Hash");

        var hash = jdbc.sql("SELECT password_hash FROM users WHERE email = :e").param("e", email)
            .query(String.class).single();
        assertThat(hash).startsWith("$argon2id$");

        // 重设密码的令牌：库里只有哈希，任何一行都不含明文
        assertThat(client().post("/api/auth/password/forgot", Map.of("email", email)).status()).isEqualTo(202);
        var token = mail.lastToken(email);
        var stored = jdbc.sql("""
                SELECT t.token_hash FROM user_tokens t JOIN users u ON u.id = t.user_id
                WHERE u.email = :e AND t.purpose = 'reset_password'
                """)
            .param("e", email).query(String.class).single();
        assertThat(stored).isNotEqualTo(token);
        var plain = jdbc.sql("SELECT count(*) FROM user_tokens WHERE token_hash = :t").param("t", token)
            .query(Long.class).single();
        assertThat(plain).isZero();

        // 设密码的令牌（还没设过密码的人点忘记密码）也一样
        var newcomerEmail = uniqueEmail("newcomer");
        var newcomer = accounts.employee(newcomerEmail, "Newcomer");
        jdbc.sql("UPDATE users SET password_hash = NULL WHERE id = :id").param("id", newcomer).update();
        assertThat(client().post("/api/auth/password/forgot", Map.of("email", newcomerEmail)).status())
            .isEqualTo(202);
        var setToken = mail.setPasswordToken(newcomerEmail);
        var setStored = jdbc.sql("SELECT token_hash FROM user_tokens WHERE user_id = :u AND purpose = 'set_password'")
            .param("u", newcomer).query(String.class).single();
        assertThat(setStored).isNotEqualTo(setToken);
        assertThat(jdbc.sql("SELECT count(*) FROM user_tokens WHERE token_hash = :t").param("t", setToken)
            .query(Long.class).single()).isZero();
    }

    @Test
    void wrongPasswordAndUnknownEmailGiveTheSameAnswer() {
        var email = uniqueEmail("same");
        signedUp(email, "Same");

        var wrongPassword = client().post("/api/auth/login", Map.of("email", email, "password", "wrong-password-1"));
        var unknownEmail = client().post("/api/auth/login",
            Map.of("email", uniqueEmail("nobody"), "password", "wrong-password-1"));

        assertThat(wrongPassword.status()).isEqualTo(401);
        assertThat(unknownEmail.status()).isEqualTo(401);
        assertThat(wrongPassword.body()).isEqualTo(unknownEmail.body());
    }

    @Test
    void fiveFailuresLockTheEmailForFifteenMinutes() {
        var email = uniqueEmail("lock");
        signedUp(email, "Lock");
        var attacker = client();

        for (int i = 0; i < 5; i++) {
            assertThat(attacker.post("/api/auth/login", Map.of("email", email, "password", "guess-" + i)).status())
                .isEqualTo(401);
        }
        var locked = attacker.post("/api/auth/login", Map.of("email", email, "password", PASSWORD));

        assertThat(locked.status()).isEqualTo(429);
        assertThat(locked.code()).isEqualTo("too_many_attempts");
        long retryAfter = Long.parseLong(locked.raw().headers().firstValue("Retry-After").orElseThrow());
        assertThat(retryAfter).isBetween(14 * 60L, 15 * 60L);
    }

    @Test
    void sessionCookieIsHttpOnlyLaxAndPersistent() {
        var email = uniqueEmail("cookie");
        signedUp(email, "Cookie");

        var login = client().post("/api/auth/login", Map.of("email", email, "password", PASSWORD));
        var setCookie = login.raw().headers().allValues("set-cookie").stream()
            .filter(c -> c.startsWith("SESSION=")).findFirst().orElseThrow();

        assertThat(setCookie).contains("HttpOnly").contains("SameSite=Lax").contains("Max-Age=2592000");
    }

    @Test
    void signingInIssuesANewSessionId() {
        var email = uniqueEmail("fixation");
        var client = signedUp(email, "Fix");
        var before = client.cookie("SESSION");

        client.post("/api/auth/login", Map.of("email", email, "password", PASSWORD));

        assertThat(before).isNotNull();
        assertThat(client.cookie("SESSION")).isNotNull().isNotEqualTo(before);
        assertThat(client.get("/api/me").status()).isEqualTo(200);
    }

    @Test
    void writesWithoutTheCsrfHeaderAreRejected() {
        var email = uniqueEmail("csrf");
        var client = signedUp(email, "Csrf");

        var response = client.postWithoutCsrf("/api/teams", Map.of("name", "Sneaky"));

        assertThat(response.status()).isEqualTo(403);
        assertThat(response.code()).isEqualTo("csrf_invalid");
    }

    @Test
    void anonymousRequestsGetJson401() {
        var response = client().get("/api/me");

        assertThat(response.status()).isEqualTo(401);
        assertThat(response.code()).isEqualTo("unauthenticated");
    }

    @Test
    void logoutEndsTheSession() {
        var client = signedUp(uniqueEmail("bye"), "Bye");

        assertThat(client.post("/api/auth/logout", null).status()).isEqualTo(204);
        assertThat(client.get("/api/me").status()).isEqualTo(401);
    }

    @Test
    void resetPasswordSignsOutEveryDevice() {
        var email = uniqueEmail("reset");
        var laptop = signedUp(email, "Reset");
        var phone = client();
        phone.post("/api/auth/login", Map.of("email", email, "password", PASSWORD));

        assertThat(client().post("/api/auth/password/forgot", Map.of("email", email)).status()).isEqualTo(202);
        var token = mail.lastToken(email);
        var reset = client().post("/api/auth/password/reset", Map.of("token", token, "password", "Brand-new-password"));

        assertThat(reset.status()).isEqualTo(204);
        assertThat(laptop.get("/api/me").status()).isEqualTo(401);
        assertThat(phone.get("/api/me").status()).isEqualTo(401);
        assertThat(client().post("/api/auth/login", Map.of("email", email, "password", PASSWORD)).status())
            .isEqualTo(401);
        assertThat(client().post("/api/auth/login", Map.of("email", email, "password", "Brand-new-password")).status())
            .isEqualTo(200);
        assertThat(client().post("/api/auth/password/reset", Map.of("token", token, "password", "Again-new-password"))
            .status()).isEqualTo(410);
    }

    @Test
    void forgotPasswordForUnknownEmailLooksTheSame() {
        var email = uniqueEmail("ghost");

        var response = client().post("/api/auth/password/forgot", Map.of("email", email));

        assertThat(response.status()).isEqualTo(202);
        assertThat(mail.to(email)).isEmpty();
    }

    @Test
    void changingPasswordSignsOutOtherDevicesOnly() {
        var email = uniqueEmail("change");
        var laptop = signedUp(email, "Change");
        var phone = client();
        phone.post("/api/auth/login", Map.of("email", email, "password", PASSWORD));

        var wrong = laptop.post("/api/me/password",
            Map.of("currentPassword", "not-my-password", "newPassword", "Another-password-2"));
        assertThat(wrong.code()).isEqualTo("wrong_password");

        var changed = laptop.post("/api/me/password",
            Map.of("currentPassword", PASSWORD, "newPassword", "Another-password-2"));

        assertThat(changed.status()).isEqualTo(204);
        assertThat(laptop.get("/api/me").status()).isEqualTo(200);
        assertThat(phone.get("/api/me").status()).isEqualTo(401);
    }

    @Test
    void mailSendingIsRateLimitedPerEmail() {
        var email = uniqueEmail("spam");
        var client = client();
        for (int i = 0; i < 5; i++) {
            assertThat(client.post("/api/auth/password/forgot", Map.of("email", email)).status()).isEqualTo(202);
        }

        assertThat(client.post("/api/auth/password/forgot", Map.of("email", email)).status()).isEqualTo(429);
    }

    @Test
    void updateProfileAndAcceptPolicy() {
        var client = signedUp(uniqueEmail("profile"), "Profile");

        var updated = client.patch("/api/me", Map.of("locale", "en", "theme", "light"));
        assertThat(updated.status()).isEqualTo(200);
        assertThat(updated.json().path("displayName").asString()).isEqualTo("Profile");
        assertThat(updated.json().path("locale").asString()).isEqualTo("en");
        assertThat(updated.json().path("theme").asString()).isEqualTo("light");

        // 聊天背景：没选过是空的；选了记在账号里，改别的不影响它；不认识的不收
        assertThat(updated.json().path("wallpaper").isNull()).isTrue();
        assertThat(client.patch("/api/me", Map.of("wallpaper", "stars")).json().path("wallpaper").asString()).isEqualTo("stars");
        assertThat(client.patch("/api/me", Map.of("theme", "dark")).json().path("wallpaper").asString()).isEqualTo("stars");
        assertThat(client.patch("/api/me", Map.of("wallpaper", "unknown")).status()).isEqualTo(400);

        assertThat(client.post("/api/me/consents", Map.of("policyVersion", policyVersion)).status()).isEqualTo(204);
        assertThat(client.post("/api/me/consents", Map.of("policyVersion", "1999-01-01")).status()).isEqualTo(409);
    }
}
