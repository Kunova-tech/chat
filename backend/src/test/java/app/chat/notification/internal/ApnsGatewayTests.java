package app.chat.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.notification.internal.NativePushSender.Device;
import app.chat.notification.internal.NativePushSender.Kind;
import app.chat.notification.internal.NativePushSender.NativePush;
import app.chat.notification.internal.PushGateway.Outcome;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPairGenerator;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 苹果 APNs：ES256 令牌、请求头、推送内容、开发版走测试服务器、哪些情况删设备、VoIP token 只收来电 */
class ApnsGatewayTests {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String TOKEN = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";

    @TempDir
    Path dir;

    /** 一次请求：哪台服务器、地址、请求头、内容 */
    record Hit(String server, String path, Map<String, String> headers, JsonNode body) {
    }

    private HttpServer production;
    private HttpServer sandbox;
    private PublicKey publicKey;
    private Path keyFile;
    private final MutableClock clock = new MutableClock(Instant.parse("2026-12-15T08:00:00Z"));
    private final List<Hit> hits = new CopyOnWriteArrayList<>();
    private volatile int status = 200;
    private volatile String reply = "";

    static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    @BeforeEach
    void setUp() throws Exception {
        // 测试里现生成一把 P-256 钥匙，写成和苹果下载的 .p8 一样的 PKCS8 PEM（不提交任何钥匙）
        var generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        var pair = generator.generateKeyPair();
        publicKey = pair.getPublic();
        keyFile = dir.resolve("apns-key.p8");
        Files.writeString(keyFile, "-----BEGIN PRIVATE KEY-----\n"
            + Base64.getMimeEncoder(64, "\n".getBytes()).encodeToString(pair.getPrivate().getEncoded())
            + "\n-----END PRIVATE KEY-----\n");
        production = server("production");
        sandbox = server("sandbox");
    }

    private HttpServer server(String name) throws IOException {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/3/device/", exchange -> {
            var headers = new LinkedHashMap<String, String>();
            exchange.getRequestHeaders().forEach((key, values) -> headers.put(key.toLowerCase(), values.getFirst()));
            hits.add(new Hit(name, exchange.getRequestURI().getPath(), headers, JSON.readTree(exchange.getRequestBody().readAllBytes())));
            var bytes = reply.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
            if (bytes.length > 0) {
                exchange.getResponseBody().write(bytes);
            }
            exchange.close();
        });
        server.start();
        return server;
    }

    @AfterEach
    void tearDown() {
        production.stop(0);
        sandbox.stop(0);
    }

    private static URI base(HttpServer server) {
        return URI.create("http://127.0.0.1:" + server.getAddress().getPort());
    }

    private ApnsClient client() {
        return new ApnsClient(keyFile, "KEY1234567", "TEAM123456", "app.chat.mobile", base(production), base(sandbox), clock);
    }

    private static Device device(String provider, boolean sandbox) {
        return new Device(UUID.randomUUID(), UUID.randomUUID(), provider, TOKEN, sandbox);
    }

    private static NativePush message(boolean urgent, String sound) {
        var data = new LinkedHashMap<String, String>();
        data.put("type", "message");
        data.put("title", "Admin");
        data.put("body", "在吗");
        data.put("url", "/chat/c/c-1");
        data.put("conversationId", "c-1");
        data.put("mention", "false");
        data.put("sound", sound);
        return new NativePush(Kind.MESSAGE, data, "c-1", urgent);
    }

    private static NativePush call(boolean silent) {
        var data = new LinkedHashMap<String, String>();
        data.put("type", "call");
        data.put("callId", "call-id");
        data.put("conversationId", "c-1");
        data.put("kind", "voice");
        data.put("callerName", "Admin");
        data.put("callSound", silent ? "off" : "soft");
        if (silent) {
            data.put("silent", "true");
        }
        return new NativePush(Kind.CALL, data, "call-call-id", true);
    }

    private static NativePush read() {
        return new NativePush(Kind.READ, Map.of("type", "read", "conversationId", "c-1", "seq", "42"), "read-c-1", false);
    }

    private static NativePush cancel() {
        return new NativePush(Kind.CALL_CANCEL, Map.of("type", "call_cancel", "callId", "call-id"), "call-call-id", true);
    }

    @Test
    void withoutKeyOrIdsItIsNotConfigured() {
        var noFile = new ApnsClient(dir.resolve("missing.p8"), "K", "T", "app.chat.mobile", base(production), base(sandbox), clock);
        var noKeyId = new ApnsClient(keyFile, "", "T", "app.chat.mobile", base(production), base(sandbox), clock);
        var noTeam = new ApnsClient(keyFile, "K", " ", "app.chat.mobile", base(production), base(sandbox), clock);
        assertThat(noFile.configured()).isFalse();
        assertThat(noKeyId.configured()).isFalse();
        assertThat(noTeam.configured()).isFalse();
        assertThat(client().configured()).isTrue();

        var gateway = new ApnsPushGateway(noFile);
        assertThat(gateway.provider()).isEqualTo("apns");
        assertThat(gateway.configured()).isFalse();
        assertThat(gateway.send(device("apns", false), message(true, "chime"))).isEqualTo(Outcome.FAILED);
        assertThat(new ApnsVoipGateway(noFile).provider()).isEqualTo("apns_voip");
        assertThat(hits).isEmpty();
    }

    @Test
    void aMessageIsAnAlertGroupedByConversation() throws Exception {
        var gateway = new ApnsPushGateway(client());

        assertThat(gateway.send(device("apns", false), message(true, "chime"))).isEqualTo(Outcome.SENT);

        var hit = hits.getFirst();
        assertThat(hit.server()).isEqualTo("production");
        assertThat(hit.path()).isEqualTo("/3/device/" + TOKEN);
        assertThat(hit.headers()).containsEntry("apns-push-type", "alert").containsEntry("apns-topic", "app.chat.mobile")
            .containsEntry("apns-priority", "10").containsEntry("apns-collapse-id", "c-1").doesNotContainKey("apns-expiration");
        var aps = hit.body().path("aps");
        assertThat(aps.path("alert").path("title").asString()).isEqualTo("Admin");
        assertThat(aps.path("alert").path("body").asString()).isEqualTo("在吗");
        assertThat(aps.path("thread-id").asString()).isEqualTo("c-1");
        assertThat(aps.path("sound").asString()).isEqualTo("default");
        assertThat(aps.path("interruption-level").asString()).isEqualTo("time-sensitive");
        // 自定义字段在最外层，都是字符串；标题和正文只在 aps 里
        assertThat(hit.body().path("type").asString()).isEqualTo("message");
        assertThat(hit.body().path("url").asString()).isEqualTo("/chat/c/c-1");
        assertThat(hit.body().path("conversationId").asString()).isEqualTo("c-1");
        assertThat(hit.body().path("mention").isString()).isTrue();
        assertThat(hit.body().has("title")).isFalse();
        assertThat(hit.body().has("body")).isFalse();

        // JWT：ES256，kid 和 iss 对，签名用钥匙验得过（64 字节的 R||S）
        var jwt = hit.headers().get("authorization").substring("bearer ".length()).split("\\.");
        var header = JSON.readTree(Base64.getUrlDecoder().decode(jwt[0]));
        var claims = JSON.readTree(Base64.getUrlDecoder().decode(jwt[1]));
        assertThat(header.path("alg").asString()).isEqualTo("ES256");
        assertThat(header.path("kid").asString()).isEqualTo("KEY1234567");
        assertThat(claims.path("iss").asString()).isEqualTo("TEAM123456");
        assertThat(claims.path("iat").asLong()).isEqualTo(clock.instant().getEpochSecond());
        var signature = Base64.getUrlDecoder().decode(jwt[2]);
        assertThat(signature).hasSize(64);
        var verifier = Signature.getInstance("SHA256withECDSAinP1363Format");
        verifier.initVerify(publicKey);
        verifier.update((jwt[0] + "." + jwt[1]).getBytes(StandardCharsets.US_ASCII));
        assertThat(verifier.verify(signature)).isTrue();
    }

    @Test
    void aQuietChannelMessageHasNoSoundAndNormalPriority() {
        var gateway = new ApnsPushGateway(client());
        assertThat(gateway.send(device("apns", false), message(false, "off"))).isEqualTo(Outcome.SENT);

        var hit = hits.getFirst();
        assertThat(hit.headers()).containsEntry("apns-priority", "5");
        assertThat(hit.body().path("aps").has("sound")).isFalse();
        assertThat(hit.body().path("aps").has("interruption-level")).isFalse();
    }

    @Test
    void readAndCallCancelAreSilentBackgroundPushes() {
        var gateway = new ApnsPushGateway(client());
        assertThat(gateway.send(device("apns", false), read())).isEqualTo(Outcome.SENT);
        assertThat(gateway.send(device("apns", false), cancel())).isEqualTo(Outcome.SENT);

        var readHit = hits.get(0);
        assertThat(readHit.headers()).containsEntry("apns-push-type", "background").containsEntry("apns-priority", "5")
            .containsEntry("apns-topic", "app.chat.mobile");
        assertThat(readHit.body().path("aps").path("content-available").asInt()).isEqualTo(1);
        assertThat(readHit.body().path("aps").has("alert")).isFalse();
        assertThat(readHit.body().path("type").asString()).isEqualTo("read");
        assertThat(readHit.body().path("conversationId").asString()).isEqualTo("c-1");
        assertThat(readHit.body().path("seq").asString()).isEqualTo("42");

        var cancelHit = hits.get(1);
        assertThat(cancelHit.headers()).containsEntry("apns-push-type", "background");
        assertThat(cancelHit.body().path("type").asString()).isEqualTo("call_cancel");
        assertThat(cancelHit.body().path("callId").asString()).isEqualTo("call-id");
    }

    @Test
    void callsAreSkippedOnTheNormalToken() {
        var gateway = new ApnsPushGateway(client());
        assertThat(gateway.send(device("apns", false), call(false))).isEqualTo(Outcome.SKIPPED);
        assertThat(hits).isEmpty();
    }

    @Test
    void theVoipTokenOnlyGetsCalls() {
        var gateway = new ApnsVoipGateway(client());
        assertThat(gateway.send(device("apns_voip", false), message(true, "chime"))).isEqualTo(Outcome.SKIPPED);
        assertThat(gateway.send(device("apns_voip", false), read())).isEqualTo(Outcome.SKIPPED);
        assertThat(gateway.send(device("apns_voip", false), cancel())).isEqualTo(Outcome.SKIPPED);
        assertThat(hits).isEmpty();

        assertThat(gateway.send(device("apns_voip", false), call(true))).isEqualTo(Outcome.SENT);
        var hit = hits.getFirst();
        assertThat(hit.headers()).containsEntry("apns-push-type", "voip").containsEntry("apns-topic", "app.chat.mobile.voip")
            .containsEntry("apns-priority", "10").containsEntry("apns-expiration", "0")
            .containsEntry("apns-collapse-id", "call-call-id");
        assertThat(hit.body().has("aps")).isFalse();
        assertThat(hit.body().path("type").asString()).isEqualTo("call");
        assertThat(hit.body().path("callId").asString()).isEqualTo("call-id");
        assertThat(hit.body().path("callSound").asString()).isEqualTo("off");
        assertThat(hit.body().path("silent").asString()).isEqualTo("true");
    }

    @Test
    void developmentBuildsGoToTheSandbox() {
        var gateway = new ApnsVoipGateway(client());
        assertThat(gateway.send(device("apns_voip", true), call(false))).isEqualTo(Outcome.SENT);
        assertThat(new ApnsPushGateway(client()).send(device("apns", true), read())).isEqualTo(Outcome.SENT);
        assertThat(hits).extracting(Hit::server).containsExactly("sandbox", "sandbox");
    }

    @Test
    void theSameTokenIsReusedForFortyMinutes() {
        var gateway = new ApnsPushGateway(client());
        gateway.send(device("apns", false), read());
        clock.advance(Duration.ofMinutes(39));
        gateway.send(device("apns", false), read());
        clock.advance(Duration.ofMinutes(2));
        gateway.send(device("apns", false), read());

        var auth = hits.stream().map(h -> h.headers().get("authorization")).toList();
        assertThat(auth.get(1)).isEqualTo(auth.get(0));
        assertThat(auth.get(2)).isNotEqualTo(auth.get(1));
    }

    @Test
    void anExpiredProviderTokenIsSignedAgain() {
        var gateway = new ApnsPushGateway(client());
        status = 403;
        reply = "{\"reason\":\"ExpiredProviderToken\"}";
        assertThat(gateway.send(device("apns", false), read())).isEqualTo(Outcome.FAILED);
        status = 200;
        reply = "";
        clock.advance(Duration.ofSeconds(1));
        assertThat(gateway.send(device("apns", false), read())).isEqualTo(Outcome.SENT);
        assertThat(hits.get(1).headers().get("authorization")).isNotEqualTo(hits.get(0).headers().get("authorization"));
    }

    @Test
    void goneTokensAreDeletedButBadTokensAreNot() {
        var gateway = new ApnsPushGateway(client());
        status = 410;
        reply = "{\"reason\":\"Unregistered\",\"timestamp\":1765785600000}";
        assertThat(gateway.send(device("apns", false), read())).isEqualTo(Outcome.GONE);

        status = 400;
        reply = "{\"reason\":\"Unregistered\"}";
        assertThat(gateway.send(device("apns", false), read())).isEqualTo(Outcome.GONE);

        // 多半是 sandbox 标错了：只算失败，设备留着
        reply = "{\"reason\":\"BadDeviceToken\"}";
        assertThat(gateway.send(device("apns", false), read())).isEqualTo(Outcome.FAILED);

        status = 503;
        reply = "{\"reason\":\"ServiceUnavailable\"}";
        assertThat(gateway.send(device("apns", false), read())).isEqualTo(Outcome.FAILED);
    }

    @Test
    void tokensThatAreNotHexAreNeverPutInTheAddress() {
        var gateway = new ApnsPushGateway(client());
        var bad = new Device(UUID.randomUUID(), UUID.randomUUID(), "apns", "../../evil?x=1", false);
        assertThat(gateway.send(bad, read())).isEqualTo(Outcome.FAILED);
        assertThat(hits).isEmpty();
    }

    @Test
    void theDispatcherRoutesByProvider() {
        var client = client();
        var dispatcher = new NativePushDispatcher(List.of(new ApnsPushGateway(client), new ApnsVoipGateway(client)));
        assertThat(dispatcher.send(device("apns_voip", false), call(false))).isEqualTo(Outcome.SENT);
        assertThat(dispatcher.send(device("apns", false), call(false))).isEqualTo(Outcome.SKIPPED);
        assertThat(dispatcher.send(device("apns_voip", false), message(true, "chime"))).isEqualTo(Outcome.SKIPPED);
        assertThat(dispatcher.send(device("apns", false), message(true, "chime"))).isEqualTo(Outcome.SENT);
        // 没有对应网关的（比如没配的那家）算暂时失败
        assertThat(dispatcher.send(device("fcm", false), message(true, "chime"))).isEqualTo(Outcome.FAILED);
        assertThat(hits).extracting(h -> h.headers().get("apns-push-type")).containsExactly("voip", "alert");
    }
}
