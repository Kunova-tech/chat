package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.IntegrationTest;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 每个已登录的请求都查一次账号还能不能用（InactiveAccountFilter）。这里直接改数据库、不走停用接口，
 * 像是停用时删会话失败了（或者有个登录请求在退出之后才存下会话）：会话也马上用不了，WebSocket 也连不上。
 */
class InactiveSessionTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Test
    void disabledAccountLosesItsSession() throws Exception {
        var code = newCompanyCode();
        var username = newUsername();
        var id = accounts.employee(code, username, uniqueEmail(username), "Missed Revoke");
        var client = signedIn(username + "@" + code);
        var cookie = "SESSION=" + client.cookie("SESSION");
        assertThat(client.get("/api/me").status()).isEqualTo(200);

        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", id).update();

        var me = client.get("/api/me");
        assertThat(me.status()).isEqualTo(401);
        assertThat(me.code()).isEqualTo("unauthenticated");
        assertThat(rawGet("/ws", cookie).statusCode()).isEqualTo(401);
        // 会话已经作废：就算账号又被启用，旧的 Cookie 也不能再用，要重新登录
        jdbc.sql("UPDATE users SET status = 'active' WHERE id = :id").param("id", id).update();
        assertThat(rawGet("/api/me", cookie).statusCode()).isEqualTo(401);
    }

    @Test
    void disabledCompanyLosesItsSessions() throws Exception {
        var code = newCompanyCode();
        var username = newUsername();
        accounts.employee(code, username, uniqueEmail(username), "Company Gone");
        var client = signedIn(username + "@" + code);
        var cookie = "SESSION=" + client.cookie("SESSION");

        jdbc.sql("UPDATE companies SET disabled_at = now() WHERE code = :code").param("code", code).update();

        assertThat(client.get("/api/me").status()).isEqualTo(401);
        assertThat(client.get("/api/teams").status()).isEqualTo(401);
        assertThat(rawGet("/ws", cookie).statusCode()).isEqualTo(401);
    }

    /** 同一个浏览器里还留着被停用的人的 Cookie，另一个人照样能登录（登录接口是公开的，只是当他没登录）。 */
    @Test
    void someoneElseCanStillSignInOnTheSameBrowser() {
        var code = newCompanyCode();
        var gone = newUsername();
        var goneId = accounts.employee(code, gone, uniqueEmail(gone), "Gone");
        var next = newUsername();
        accounts.employee(code, next, uniqueEmail(next), "Next");
        var browser = signedIn(gone + "@" + code);
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", goneId).update();

        var login = browser.post("/api/auth/login", Map.of("username", next + "@" + code, "password", PASSWORD));

        assertThat(login.status()).as(login.body()).isEqualTo(200);
        assertThat(browser.get("/api/me").json().path("displayName").asString()).isEqualTo("Next");
    }

    @Test
    void activeAccountsAreUntouched() {
        var code = newCompanyCode();
        var username = newUsername();
        accounts.employee(code, username, uniqueEmail(username), "Still Here");
        var client = signedIn(username + "@" + code);

        for (int i = 0; i < 3; i++) {
            assertThat(client.get("/api/me").status()).isEqualTo(200);
        }
    }

    private HttpResponse<String> rawGet(String path, String cookie) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).GET()
            .header("Cookie", cookie);
        return HttpClient.newHttpClient().send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private static String newCompanyCode() {
        return "ia-" + UUID.randomUUID().toString().substring(0, 8);
    }

    private static String newUsername() {
        return "u" + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
    }
}
