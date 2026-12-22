package app.chat.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.notification.internal.NativePushSender.Kind;
import app.chat.notification.internal.NativePushSender.NativePush;
import app.chat.notification.internal.PushGateway.Outcome;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 华为推送（Push Kit 服务端接口）：client_credentials 换 token；新消息用通知消息（系统代为显示），已读用透传消息 */
class HmsPushGatewayTests {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private HttpServer server;
    private final List<String> tokenForms = new CopyOnWriteArrayList<>();
    private final List<JsonNode> sends = new CopyOnWriteArrayList<>();
    private final AtomicInteger tokenCalls = new AtomicInteger();
    private volatile String sendBody = "{\"code\":\"80000000\",\"msg\":\"Success\",\"requestId\":\"1\"}";
    private volatile int sendStatus = 200;

    @BeforeEach
    void setUp() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/oauth2/v3/token", exchange -> {
            tokenCalls.incrementAndGet();
            tokenForms.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            reply(exchange, 200, "{\"access_token\":\"hms-at\",\"expires_in\":3600,\"token_type\":\"Bearer\"}");
        });
        server.createContext("/v1/10086/messages:send", exchange -> {
            assertThat(exchange.getRequestHeaders().getFirst("Authorization")).isEqualTo("Bearer hms-at");
            sends.add(JSON.readTree(exchange.getRequestBody().readAllBytes()));
            reply(exchange, sendStatus, sendBody);
        });
        server.start();
    }

    @AfterEach
    void tearDown() {
        server.stop(0);
    }

    private static void reply(HttpExchange exchange, int status, String body) throws IOException {
        var bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    private String base() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private HmsPushGateway gateway(String appId, String secret) {
        return new HmsPushGateway(appId, secret, URI.create(base() + "/oauth2/v3/token"), URI.create(base() + "/v1/"));
    }

    private static NativePush message() {
        return new NativePush(Kind.MESSAGE, Map.of("type", "message", "title", "Admin · #综合", "body", "@Member 看一下",
            "url", "/t/t1/c/c1", "conversationId", "c1", "tag", "c1"), "c1", true);
    }

    @Test
    void withoutAnAppIdItIsNotConfigured() {
        var gateway = gateway("", "");
        assertThat(gateway.provider()).isEqualTo("hms");
        assertThat(gateway.configured()).isFalse();
        assertThat(gateway.send("t", message())).isEqualTo(Outcome.FAILED);
        assertThat(tokenCalls.get()).isZero();
    }

    @Test
    void aNewMessageIsANotificationMessageThatOpensTheConversation() {
        var gateway = gateway("10086", "s3cret");
        assertThat(gateway.send("device", message())).isEqualTo(Outcome.SENT);
        assertThat(gateway.send("device", message())).isEqualTo(Outcome.SENT);

        assertThat(tokenCalls.get()).isEqualTo(1);
        assertThat(tokenForms.getFirst()).contains("grant_type=client_credentials").contains("client_id=10086")
            .contains("client_secret=s3cret");
        var message = sends.getFirst().path("message");
        assertThat(message.path("token").get(0).asString()).isEqualTo("device");
        var android = message.path("android");
        assertThat(android.path("urgency").asString()).isEqualTo("HIGH");
        var notification = android.path("notification");
        assertThat(notification.path("title").asString()).isEqualTo("Admin · #综合");
        assertThat(notification.path("body").asString()).isEqualTo("@Member 看一下");
        assertThat(notification.path("tag").asString()).isEqualTo("c1");
        // App 开着时华为系统不要弹（WebSocket 已经在更新页面），和 FCM 那边外壳自己不弹一样
        assertThat(notification.path("foreground_show").isBoolean()).isTrue();
        assertThat(notification.path("foreground_show").asBoolean()).isFalse();
        assertThat(notification.path("click_action").path("type").asInt()).isEqualTo(1);
        assertThat(notification.path("click_action").path("intent").asString())
            .isEqualTo("intent:#Intent;action=app.chat.mobile.OPEN_URL;S.url=%2Ft%2Ft1%2Fc%2Fc1;launchFlags=0x14000000;end");
        // data 是 JSON 字符串（华为的格式），外壳在前台时自己处理
        assertThat(JSON.readTree(message.path("data").asString()).path("conversationId").asString()).isEqualTo("c1");
    }

    @Test
    void theTestNotificationShowsEvenWithTheAppOpen() {
        var data = new java.util.LinkedHashMap<String, String>();
        data.put("type", "message");
        data.put("title", "Chat");
        data.put("body", "test");
        data.put("url", "/profile");
        data.put("tag", "test");
        var message = HmsPushGateway.message("device", new NativePushSender.NativePush(NativePushSender.Kind.MESSAGE, data, "test", true));
        // 「发一条测试通知」是在 App 里点的
        assertThat(((java.util.Map<?, ?>) ((java.util.Map<?, ?>) message.get("android")).get("notification")).get("foreground_show")).isEqualTo(true);
    }

    @Test
    void aReadSyncIsADataMessageOnly() {
        var gateway = gateway("10086", "s3cret");
        var read = new NativePush(Kind.READ, Map.of("type", "read", "conversationId", "c1", "seq", "7"), "read-c1", false);
        assertThat(gateway.send("device", read)).isEqualTo(Outcome.SENT);

        var message = sends.getFirst().path("message");
        assertThat(message.path("android").has("notification")).isFalse();
        assertThat(message.path("android").path("urgency").asString()).isEqualTo("NORMAL");
        assertThat(JSON.readTree(message.path("data").asString()).path("seq").asString()).isEqualTo("7");
    }

    @Test
    void callIsPassThroughWithHighUrgency() {
        for (var kind : List.of(Kind.CALL, Kind.CALL_CANCEL)) {
            var push = new NativePush(kind, Map.of("type", "call", "callId", "k1"), "call-k1", true);
            var message = HmsPushGateway.message("device", push);
            var android = (Map<?, ?>) message.get("android");
            assertThat(android.containsKey("notification")).isFalse();
            assertThat(android.get("urgency")).isEqualTo("HIGH");
            assertThat(android.get("ttl")).isEqualTo("30s");
            assertThat(message.get("data").toString()).contains("k1");
        }
    }

    @Test
    void invalidTokensAreGoneAndOtherErrorsAreTemporary() {
        var gateway = gateway("10086", "s3cret");
        sendBody = "{\"code\":\"80300007\",\"msg\":\"All the tokens are invalid\",\"requestId\":\"2\"}";
        assertThat(gateway.send("old", message())).isEqualTo(Outcome.GONE);

        sendStatus = 503;
        sendBody = "{\"code\":\"81000001\",\"msg\":\"System inner error\"}";
        assertThat(gateway.send("t", message())).isEqualTo(Outcome.FAILED);
    }
}
