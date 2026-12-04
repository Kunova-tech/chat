package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 用临时密码登录的会话，改密码之前只能调几个接口（PasswordChangeGate），
 * 用 POST /api/me/password/initial 设好自己的密码以后恢复正常。
 */
class PasswordChangeGateTests extends IntegrationTest {

    private static final String NEW_PASSWORD = "my-own-password-1";

    @Autowired
    JdbcClient jdbc;

    @Test
    void gateBlocksEverythingElse() {
        var login = mustChangeAccount();
        var client = signedIn(login);

        var teams = client.get("/api/teams");
        assertThat(teams.status()).isEqualTo(403);
        assertThat(teams.code()).isEqualTo("password_change_required");
        // 写请求和旧的改密码接口也挡
        assertThat(client.post("/api/teams", Map.of("name", "Nope")).code()).isEqualTo("password_change_required");
        assertThat(client.post("/api/me/password", Map.of("currentPassword", PASSWORD, "newPassword", NEW_PASSWORD))
            .code()).isEqualTo("password_change_required");
        assertThat(client.patch("/api/me", Map.of("locale", "en")).code()).isEqualTo("password_change_required");

        var me = client.get("/api/me");
        assertThat(me.status()).isEqualTo(200);
        assertThat(me.json().path("mustChangePassword").asBoolean()).isTrue();
        assertThat(client.get("/api/auth/csrf").status()).isEqualTo(204);
        assertThat(client.get("/api/privacy/policy").status()).isEqualTo(200);
        assertThat(client.post("/api/me/consents", Map.of("policyVersion", policyVersion)).status()).isEqualTo(204);
        assertThat(client.post("/api/auth/logout", null).status()).isEqualTo(204);
        assertThat(client.get("/api/me").status()).isEqualTo(401);
    }

    @Test
    void initialPasswordOpensTheGate() {
        var login = mustChangeAccount();
        var client = signedIn(login);
        var otherDevice = signedIn(login);

        var changed = client.post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD));

        assertThat(changed.status()).as(changed.body()).isEqualTo(204);
        assertThat(client.get("/api/teams").status()).isEqualTo(200);
        assertThat(client.get("/api/me").json().path("mustChangePassword").asBoolean()).isFalse();
        // 其他设备（也是用临时密码登录的）被退出
        assertThat(otherDevice.get("/api/me").status()).isEqualTo(401);

        var oldPassword = client().post("/api/auth/login", Map.of("username", login, "password", PASSWORD));
        assertThat(oldPassword.status()).isEqualTo(401);
        var fresh = client();
        var newPassword = fresh.post("/api/auth/login", Map.of("username", login, "password", NEW_PASSWORD));
        assertThat(newPassword.status()).isEqualTo(200);
        assertThat(newPassword.json().path("mustChangePassword").asBoolean()).isFalse();
        assertThat(fresh.get("/api/teams").status()).isEqualTo(200);
    }

    @Test
    void initialPasswordOnlyOnce() {
        var client = signedIn(mustChangeAccount());
        assertThat(client.post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD)).status())
            .isEqualTo(204);

        var again = client.post("/api/me/password/initial", Map.of("newPassword", "another-password-2"));

        assertThat(again.status()).isEqualTo(409);
        assertThat(again.code()).isEqualTo("password_already_set");
    }

    @Test
    void initialPasswordNotForNormalAccounts() {
        var again = employee("kunzz", "Normal").post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD));

        assertThat(again.status()).isEqualTo(409);
        assertThat(again.code()).isEqualTo("password_already_set");
    }

    /**
     * 管理员重发了临时密码，可某个平常登录的会话没退出成功（比如删会话时 Redis 出错）：
     * 这个会话不是用临时密码登录的，不能拿它不填临时密码就设新密码。
     */
    @Test
    void initialPasswordNeedsATemporarySession() {
        var username = "u" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        var id = accounts.employee("kunzz", username, uniqueEmail(username), "Normal Then Reset");
        var normal = signedIn(username + "@kunzz");
        accounts.requirePasswordChange(id, Instant.now().plus(Duration.ofHours(72)));
        var hashBefore = passwordHash(id);

        var sneaky = normal.post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD));

        assertThat(sneaky.status()).isEqualTo(409);
        assertThat(sneaky.code()).isEqualTo("password_already_set");
        assertThat(passwordHash(id)).isEqualTo(hashBefore);
        assertThat(client().post("/api/auth/login", Map.of("username", username + "@kunzz", "password", NEW_PASSWORD))
            .status()).isEqualTo(401);
    }

    @Test
    void shortPasswordRejected() {
        var client = signedIn(mustChangeAccount());

        var tooShort = client.post("/api/me/password/initial", Map.of("newPassword", "123456789"));

        assertThat(tooShort.status()).isEqualTo(400);
        assertThat(tooShort.code()).isEqualTo("validation_failed");
        assertThat(client.get("/api/teams").code()).isEqualTo("password_change_required");
    }

    @Test
    void webSocketHandshakeIsBlocked() throws Exception {
        var client = signedIn(mustChangeAccount());

        var handshake = rawGet("/ws", "SESSION=" + client.cookie("SESSION"));
        assertThat(handshake.statusCode()).isEqualTo(403);
        assertThat(handshake.body()).contains("password_change_required");
        assertThatThrownBy(() -> StompTestClient.connect(port, client).close()).isInstanceOf(Exception.class);

        assertThat(client.post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD)).status())
            .isEqualTo(204);
        try (var socket = StompTestClient.connect(port, client)) {
            assertThat(socket).isNotNull();
        }
    }

    /** 新密码不能就是临时密码，不然邮件里的临时密码就永远能用了。 */
    @Test
    void sameAsTemporaryRejected() {
        var client = signedIn(mustChangeAccount());

        var same = client.post("/api/me/password/initial", Map.of("newPassword", PASSWORD));

        assertThat(same.status()).isEqualTo(400);
        assertThat(same.code()).isEqualTo("same_as_temporary");
        assertThat(client.get("/api/me").json().path("mustChangePassword").asBoolean()).isTrue();
        assertThat(client.get("/api/teams").code()).isEqualTo("password_change_required");
    }

    /** 临时密码快过期时登录，会话能开 30 天；过期以后就不能再拿这个会话设密码了。 */
    @Test
    void expiredTempPasswordCannotBeReplaced() {
        var username = "u" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        var id = accounts.employee("kunzz", username, uniqueEmail(username), "Temp");
        accounts.requirePasswordChange(id, Instant.now().plus(Duration.ofHours(1)));
        var client = signedIn(username + "@kunzz");
        accounts.requirePasswordChange(id, Instant.now().minus(Duration.ofMinutes(1)));

        var late = client.post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD));

        assertThat(late.status()).isEqualTo(401);
        assertThat(late.code()).isEqualTo("temp_password_expired");
        var newPassword = client().post("/api/auth/login", Map.of("username", username + "@kunzz", "password", NEW_PASSWORD));
        assertThat(newPassword.status()).isEqualTo(401);
    }

    /** 过滤器排在 Spring Security 后面：没登录的请求照旧是安全层的 401，不是改密码的 403。 */
    @Test
    void anonymousStillGetsUnauthenticated() throws Exception {
        var teams = client().get("/api/teams");
        assertThat(teams.status()).isEqualTo(401);
        assertThat(teams.code()).isEqualTo("unauthenticated");
        assertThat(client().post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD)).status())
            .isEqualTo(401);
        assertThat(rawGet("/ws", null).statusCode()).isEqualTo(401);
    }

    /** 必须改密码的会话不带 CSRF 头写请求：先被 Spring Security 拦成 csrf_invalid，说明安全层在改密码过滤器前面。 */
    @Test
    void securityRunsBeforeTheGate() {
        var client = signedIn(mustChangeAccount());

        var noCsrf = client.postWithoutCsrf("/api/teams", Map.of("name", "Nope"));

        assertThat(noCsrf.status()).isEqualTo(403);
        assertThat(noCsrf.code()).isEqualTo("csrf_invalid");
        // 带上 CSRF 头才轮到改密码的过滤器
        assertThat(client.post("/api/teams", Map.of("name", "Nope")).code()).isEqualTo("password_change_required");
    }

    /** 新员工，必须改密码、临时密码 72 小时后过期，返回登录名。 */
    private String mustChangeAccount() {
        var username = "u" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
        var id = accounts.employee("kunzz", username, uniqueEmail(username), "Temp");
        accounts.requirePasswordChange(id, Instant.now().plus(Duration.ofHours(72)));
        return username + "@kunzz";
    }

    private String passwordHash(UUID id) {
        return jdbc.sql("SELECT password_hash FROM users WHERE id = :id").param("id", id).query(String.class).single();
    }

    private HttpResponse<String> rawGet(String path, String cookie) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).GET();
        if (cookie != null) {
            request.header("Cookie", cookie);
        }
        return HttpClient.newHttpClient().send(request.build(), HttpResponse.BodyHandlers.ofString());
    }
}
