package app.chat.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.notification.internal.NativePushSender.Kind;
import app.chat.notification.internal.NativePushSender.NativePush;
import app.chat.notification.internal.PushGateway.Outcome;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.interfaces.RSAPublicKey;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** FCM HTTP v1：服务账号换 access token（RS256 JWT），只发 data 消息，失效的 token 认出来 */
class FcmPushGatewayTests {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    @TempDir
    Path dir;

    private HttpServer server;
    private RSAPublicKey publicKey;
    private Path credentials;
    private final List<String> assertions = new CopyOnWriteArrayList<>();
    private final List<JsonNode> sends = new CopyOnWriteArrayList<>();
    private final List<String> authHeaders = new CopyOnWriteArrayList<>();
    private final AtomicInteger tokenCalls = new AtomicInteger();
    private volatile int sendStatus = 200;
    private volatile String sendBody = "{\"name\":\"projects/p/messages/1\"}";

    @BeforeEach
    void setUp() throws Exception {
        var generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        var pair = generator.generateKeyPair();
        publicKey = (RSAPublicKey) pair.getPublic();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/token", exchange -> {
            tokenCalls.incrementAndGet();
            var form = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            for (var part : form.split("&")) {
                var kv = part.split("=", 2);
                if (kv[0].equals("assertion")) {
                    assertions.add(URLDecoder.decode(kv[1], StandardCharsets.UTF_8));
                }
            }
            reply(exchange, 200, "{\"access_token\":\"at-1\",\"expires_in\":3600,\"token_type\":\"Bearer\"}");
        });
        server.createContext("/v1/projects/demo-project/messages:send", exchange -> {
            authHeaders.add(exchange.getRequestHeaders().getFirst("Authorization"));
            sends.add(JSON.readTree(exchange.getRequestBody().readAllBytes()));
            reply(exchange, sendStatus, sendBody);
        });
        server.start();
        var pem = "-----BEGIN PRIVATE KEY-----\n"
            + Base64.getMimeEncoder(64, "\n".getBytes()).encodeToString(pair.getPrivate().getEncoded())
            + "\n-----END PRIVATE KEY-----\n";
        credentials = dir.resolve("fcm.json");
        Files.writeString(credentials, JSON.writeValueAsString(Map.of(
            "type", "service_account", "project_id", "demo-project", "client_email", "push@demo-project.iam.gserviceaccount.com",
            "private_key", pem, "token_uri", base() + "/token")));
    }

    @AfterEach
    void tearDown() {
        server.stop(0);
    }

    private String base() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private static void reply(com.sun.net.httpserver.HttpExchange exchange, int status, String body) throws IOException {
        var bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    private FcmPushGateway gateway() {
        return new FcmPushGateway(credentials, URI.create(base() + "/v1/projects/"));
    }

    private static NativePush message(boolean urgent) {
        return new NativePush(Kind.MESSAGE, Map.of("type", "message", "title", "Admin", "url", "/chat/c/1"), "conv-1", urgent);
    }

    @Test
    void withoutACredentialsFileItIsNotConfigured() {
        var gateway = new FcmPushGateway(dir.resolve("missing.json"), URI.create(base() + "/v1/projects/"));
        assertThat(gateway.provider()).isEqualTo("fcm");
        assertThat(gateway.configured()).isFalse();
        assertThat(gateway.send("token", message(true))).isEqualTo(Outcome.FAILED);
        assertThat(tokenCalls.get()).isZero();
    }

    @Test
    void signsAServiceAccountJwtAndSendsADataMessage() throws Exception {
        var gateway = gateway();
        assertThat(gateway.configured()).isTrue();

        assertThat(gateway.send("device-token", message(true))).isEqualTo(Outcome.SENT);
        assertThat(gateway.send("device-token", message(false))).isEqualTo(Outcome.SENT);

        // access token 缓存着，只换一次
        assertThat(tokenCalls.get()).isEqualTo(1);
        var jwt = assertions.getFirst().split("\\.");
        var header = JSON.readTree(Base64.getUrlDecoder().decode(jwt[0]));
        var claims = JSON.readTree(Base64.getUrlDecoder().decode(jwt[1]));
        assertThat(header.path("alg").asString()).isEqualTo("RS256");
        assertThat(claims.path("iss").asString()).isEqualTo("push@demo-project.iam.gserviceaccount.com");
        assertThat(claims.path("scope").asString()).isEqualTo("https://www.googleapis.com/auth/firebase.messaging");
        assertThat(claims.path("aud").asString()).isEqualTo(base() + "/token");
        assertThat(claims.path("exp").asLong() - claims.path("iat").asLong()).isEqualTo(3600);
        var verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(publicKey);
        verifier.update((jwt[0] + "." + jwt[1]).getBytes(StandardCharsets.US_ASCII));
        assertThat(verifier.verify(Base64.getUrlDecoder().decode(jwt[2]))).isTrue();

        assertThat(authHeaders).containsOnly("Bearer at-1");
        var first = sends.getFirst().path("message");
        assertThat(first.path("token").asString()).isEqualTo("device-token");
        assertThat(first.has("notification")).isFalse();
        assertThat(first.path("data").path("title").asString()).isEqualTo("Admin");
        assertThat(first.path("android").path("priority").asString()).isEqualTo("HIGH");
        assertThat(first.path("android").path("collapse_key").asString()).isEqualTo("conv-1");
        assertThat(sends.get(1).path("message").path("android").path("priority").asString()).isEqualTo("NORMAL");
    }

    /** FCM 每台手机只留 4 个 collapse_key：来电不带，免得被几个会话的消息挤掉；过了响铃时间就作废 */
    @Test
    void callsAreNotCollapsedWithMessagesAndExpire() {
        var gateway = gateway();
        for (var kind : List.of(Kind.CALL, Kind.CALL_CANCEL)) {
            gateway.send("device-token", new NativePush(kind, Map.of("type", "call", "callId", "k1"), "call-k1", true));
            var android = sends.getLast().path("message").path("android");
            assertThat(android.has("collapse_key")).isFalse();
            assertThat(android.path("ttl").asString()).isEqualTo("30s");
            assertThat(android.path("priority").asString()).isEqualTo("HIGH");
        }
    }

    @Test
    void unregisteredTokensAreGoneAndServerErrorsAreTemporary() {
        var gateway = gateway();
        sendStatus = 404;
        sendBody = "{\"error\":{\"code\":404,\"status\":\"NOT_FOUND\",\"details\":[{\"errorCode\":\"UNREGISTERED\"}]}}";
        assertThat(gateway.send("old", message(true))).isEqualTo(Outcome.GONE);

        // 400 也可能是我们自己的消息格式写错了：不删设备，免得一个 bug 删掉所有人的 token
        sendStatus = 400;
        sendBody = "{\"error\":{\"code\":400,\"status\":\"INVALID_ARGUMENT\",\"details\":[{\"errorCode\":\"INVALID_ARGUMENT\"}]}}";
        assertThat(gateway.send("not-a-token", message(true))).isEqualTo(Outcome.FAILED);

        sendStatus = 503;
        sendBody = "{\"error\":{\"code\":503,\"status\":\"UNAVAILABLE\"}}";
        assertThat(gateway.send("t", message(true))).isEqualTo(Outcome.FAILED);
    }
}
