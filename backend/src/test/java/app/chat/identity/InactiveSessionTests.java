package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.IntegrationTest;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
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
        var email = uniqueEmail("missed");
        var id = accounts.employee(email, "Missed Revoke");
        var client = signedIn(email);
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

    /** 同一个浏览器里还留着被停用的人的 Cookie，另一个人照样能登录（登录接口是公开的，只是当他没登录）。 */
    @Test
    void someoneElseCanStillSignInOnTheSameBrowser() {
        var gone = uniqueEmail("gone");
        var goneId = accounts.employee(gone, "Gone");
        var next = uniqueEmail("next");
        accounts.employee(next, "Next");
        var browser = signedIn(gone);
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", goneId).update();

        var login = browser.post("/api/auth/login", Map.of("email", next, "password", PASSWORD));

        assertThat(login.status()).as(login.body()).isEqualTo(200);
        assertThat(browser.get("/api/me").json().path("displayName").asString()).isEqualTo("Next");
    }

    /** 上线脚本清掉密码的人，下一个请求就退出。 */
    @Test
    void clearingThePasswordEndsTheSession() {
        var email = uniqueEmail("ann");
        var client = signedUp(email, "Ann");
        assertThat(client.get("/api/me").status()).isEqualTo(200);

        jdbc.sql("UPDATE users SET password_hash = NULL WHERE company_id = (SELECT id FROM companies WHERE code = 'kunzz')"
                + " AND email = :email")
            .param("email", email).update();

        assertThat(client.get("/api/me").status()).isEqualTo(401);
    }

    /** 只有 kunzz 的人能用：已经登录的人被挪到别的公司，下一个请求就退出（别的公司的账号进不来）。 */
    @Test
    void accountInAnotherCompanyLosesItsSession() {
        var email = uniqueEmail("moved");
        var id = accounts.employee(email, "Moved Away");
        var client = signedIn(email);
        assertThat(client.get("/api/me").status()).isEqualTo(200);

        jdbc.sql("UPDATE users SET company_id = :c WHERE id = :id")
            .param("c", accounts.company("x" + java.util.UUID.randomUUID().toString().substring(0, 8)))
            .param("id", id).update();

        var me = client.get("/api/me");
        assertThat(me.status()).isEqualTo(401);
        assertThat(me.code()).isEqualTo("unauthenticated");
    }

    @Test
    void activeAccountsAreUntouched() {
        var email = uniqueEmail("still");
        accounts.employee(email, "Still Here");
        var client = signedIn(email);

        for (int i = 0; i < 3; i++) {
            assertThat(client.get("/api/me").status()).isEqualTo(200);
        }
    }

    private HttpResponse<String> rawGet(String path, String cookie) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).GET()
            .header("Cookie", cookie);
        return HttpClient.newHttpClient().send(request.build(), HttpResponse.BodyHandlers.ofString());
    }
}
