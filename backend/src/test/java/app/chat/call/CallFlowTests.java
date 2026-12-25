package app.chat.call;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.call.internal.CallService;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.RecordingNativePushSender;
import app.chat.support.StompTestClient;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 通话：响铃、接听、拒绝、取消、超时、多人、频道开会、LiveKit 的 webhook，结束后会话里的通话记录 */
class CallFlowTests extends IntegrationTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();

    @Autowired
    private CallService calls;

    @Autowired
    private RecordingNativePushSender native_;

    @Autowired
    private JdbcClient jdbc;

    record Person(ApiClient client, String id) {
    }

    private Person person(String name) {
        var client = signedUp(uniqueEmail(name.toLowerCase()), name);
        return new Person(client, idOf(client));
    }

    private static String chat(Person from, Person... others) {
        var ids = java.util.Arrays.stream(others).map(Person::id).toList();
        var res = from.client().post("/api/chats", Map.of("userIds", ids));
        assertThat(res.status()).as(res.body()).isIn(200, 201);
        return res.json().path("id").asString();
    }

    /** 建一个团队（第一个人当负责人），返回它的默认频道 */
    private String channel(Person leader, Person... members) {
        var team = createTeam("Call team", leader.client(), java.util.Arrays.stream(members).map(Person::client)
            .toArray(ApiClient[]::new));
        for (var c : leader.client().get("/api/teams/" + team + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    private static ApiClient.Response start(Person who, String conversationId, String kind) {
        return who.client().post("/api/conversations/" + conversationId + "/calls", Map.of("kind", kind));
    }

    private static String startCall(Person who, String conversationId) {
        var res = start(who, conversationId, "voice");
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json().path("callId").asString();
    }

    private static ApiClient.Response act(Person who, String callId, String action) {
        return who.client().post("/api/calls/" + callId + "/" + action, Map.of());
    }

    private static ApiClient.Response active(Person who, String conversationId) {
        return who.client().get("/api/conversations/" + conversationId + "/calls/active");
    }

    private static long unread(Person who, String conversationId) {
        return who.client().get("/api/conversations/" + conversationId).json().path("unreadCount").asLong();
    }

    /** 会话里最后一条消息的通话信息 */
    private static JsonNode record(Person who, String conversationId) {
        var messages = who.client().get("/api/conversations/" + conversationId + "/messages").json().path("messages");
        return messages.get(messages.size() - 1).path("call");
    }

    private static JsonNode claims(String jwt) {
        return JSON.readTree(Base64.getUrlDecoder().decode(jwt.split("[.]")[1]));
    }

    private static boolean is(JsonNode event, String type, String callId) {
        return type.equals(event.path("type").asString()) && callId.equals(event.path("data").path("callId").asString());
    }

    // ---- LiveKit webhook：按 LiveKit 的规则签名（Authorization 是 JWT，里面的 sha256 是请求体的哈希） ----

    /** 每个人一个固定的连接（sid 按用户 id 算）；换设备的测试用下面带 sid 的版本 */
    private int webhook(String event, String callId, String userId, Instant at) throws Exception {
        return webhook(event, callId, userId, at, "secret", userId == null ? null : "PA_" + userId);
    }

    private int webhook(String event, String callId, String userId, Instant at, String secret) throws Exception {
        return webhook(event, callId, userId, at, secret, userId == null ? null : "PA_" + userId);
    }

    private int webhook(String event, String callId, String userId, Instant at, String secret, String sid)
        throws Exception {
        var payload = new LinkedHashMap<String, Object>();
        payload.put("event", event);
        payload.put("id", "EV_" + UUID.randomUUID());
        payload.put("createdAt", String.valueOf(at.getEpochSecond()));
        payload.put("room", Map.of("name", callId, "sid", "RM_x"));
        if (userId != null) {
            payload.put("participant", Map.of("identity", userId, "sid", sid));
        }
        byte[] body = JSON.writeValueAsBytes(payload);
        var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/livekit/webhook"))
            .header("Content-Type", "application/webhook+json")
            .header("Authorization", webhookJwt(secret, body))
            .POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
        return HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString()).statusCode();
    }

    private static String webhookJwt(String secret, byte[] body) throws Exception {
        long now = Instant.now().getEpochSecond();
        String header = B64.encodeToString("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8));
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", "devkey");
        claims.put("nbf", now - 10);
        claims.put("exp", now + 300);
        claims.put("sha256", Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(body)));
        String payload = B64.encodeToString(JSON.writeValueAsBytes(claims));
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return header + "." + payload + "."
            + B64.encodeToString(mac.doFinal((header + "." + payload).getBytes(StandardCharsets.UTF_8)));
    }

    // ---- 测试 ----

    @Test
    void dmCallRingsCalleeAndReturnsToken() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        try (var bSocket = StompTestClient.connect(port, b.client())) {
            var res = start(a, dm, "voice");
            assertThat(res.status()).as(res.body()).isEqualTo(200);
            var info = res.json();
            var callId = info.path("callId").asString();
            assertThat(info.path("conversationId").asString()).isEqualTo(dm);
            assertThat(info.path("kind").asString()).isEqualTo("voice");
            assertThat(info.path("livekitUrl").asString()).isNotBlank();
            var token = claims(info.path("token").asString());
            assertThat(token.path("video").path("room").asString()).isEqualTo(callId);
            assertThat(token.path("sub").asString()).isEqualTo(a.id());
            assertThat(token.path("exp").asLong() - token.path("nbf").asLong()).isEqualTo(600);

            var ringing = bSocket.await(e -> is(e, "call.ringing", callId));
            assertThat(ringing).isNotNull();
            assertThat(ringing.path("conversationId").asString()).isEqualTo(dm);
            assertThat(ringing.path("data").path("kind").asString()).isEqualTo("voice");
            assertThat(ringing.path("data").path("callerId").asString()).isEqualTo(a.id());
            assertThat(ringing.path("data").path("quiet").asBoolean()).isFalse();

            assertThat(callEvents.ringing(callId)).singleElement().satisfies(e -> {
                assertThat(e.calleeIds()).containsExactly(UUID.fromString(b.id()));
                assertThat(e.callerId()).isEqualTo(UUID.fromString(a.id()));
                assertThat(e.callerName()).isEqualTo("Caller");
                assertThat(e.kind()).isEqualTo("voice");
                assertThat(e.conversationId()).isEqualTo(UUID.fromString(dm));
            });

            var current = active(b, dm);
            assertThat(current.status()).isEqualTo(200);
            assertThat(current.json().path("callId").asString()).isEqualTo(callId);
            assertThat(current.json().path("startedBy").asString()).isEqualTo(a.id());
            assertThat(current.json().path("participantIds").toString()).contains(a.id()).doesNotContain(b.id());
        }
    }

    @Test
    void ringingListsCallsStillRingingForMe() {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = startCall(a, dm);

        // 被叫刚打开页面（比如点了来电通知）：问得到这个电话
        var mine = b.client().get("/api/calls/ringing");
        assertThat(mine.status()).isEqualTo(200);
        assertThat(mine.json()).singleElement().satisfies(r -> {
            assertThat(r.path("callId").asString()).isEqualTo(callId);
            assertThat(r.path("conversationId").asString()).isEqualTo(dm);
            assertThat(r.path("kind").asString()).isEqualTo("voice");
            assertThat(r.path("callerId").asString()).isEqualTo(a.id());
            assertThat(r.path("quiet").asBoolean()).isFalse();
        });
        // 主叫自己不在响
        assertThat(a.client().get("/api/calls/ringing").json()).isEmpty();

        // 拒了就不再列出来
        assertThat(act(b, callId, "decline").status()).isEqualTo(204);
        assertThat(b.client().get("/api/calls/ringing").json()).isEmpty();
    }

    @Test
    void ringingSkipsCallsPastTheRingTimeout() {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        startCall(a, dm);

        // 超过 30 秒、还没来得及被定时任务收掉的也不算在响
        clock.advance(Duration.ofSeconds(31));
        assertThat(b.client().get("/api/calls/ringing").json()).isEmpty();
    }

    @Test
    void notMemberGets404() {
        var a = person("Caller");
        var b = person("Callee");
        var c = person("Stranger");
        var dm = chat(a, b);

        assertThat(start(c, dm, "voice").status()).isEqualTo(404);
        var callId = startCall(a, dm);
        assertThat(act(c, callId, "join").status()).isEqualTo(404);
        assertThat(act(c, callId, "decline").status()).isEqualTo(404);
        assertThat(act(c, callId, "leave").status()).isEqualTo(404);
        assertThat(active(c, dm).status()).isEqualTo(404);
        assertThat(act(c, UUID.randomUUID().toString(), "join").status()).isEqualTo(404);
        // 还在响，C 的请求什么都没改
        assertThat(active(a, dm).status()).isEqualTo(200);
    }

    @Test
    void answerStopsRingingOnOtherDevices() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var bPhone = b.client();
        var bLaptop = signedIn(b.client().get("/api/me").json().path("email").asString());
        try (var phone = StompTestClient.connect(port, bPhone); var laptop = StompTestClient.connect(port, bLaptop)) {
            var callId = startCall(a, dm);
            assertThat(phone.await(e -> is(e, "call.ringing", callId))).isNotNull();
            assertThat(laptop.await(e -> is(e, "call.ringing", callId))).isNotNull();

            var joined = act(b, callId, "join");
            assertThat(joined.status()).as(joined.body()).isEqualTo(200);
            assertThat(claims(joined.json().path("token").asString()).path("sub").asString()).isEqualTo(b.id());

            for (var socket : List.of(phone, laptop)) {
                var stop = socket.await(e -> is(e, "call.stopRinging", callId));
                assertThat(stop).isNotNull();
                assertThat(stop.path("data").path("reason").asString()).isEqualTo("elsewhere");
            }
            assertThat(callEvents.stopped(callId)).anySatisfy(e ->
                assertThat(e.userIds()).containsExactly(UUID.fromString(b.id())));
        }
    }

    @Test
    void calleeDeclineEndsDmCall() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        String callId;
        try (var aSocket = StompTestClient.connect(port, a.client());
             var bSocket = StompTestClient.connect(port, b.client())) {
            var id = startCall(a, dm);
            callId = id;

            assertThat(act(b, id, "decline").status()).isEqualTo(204);

            var stop = bSocket.await(e -> is(e, "call.stopRinging", id));
            assertThat(stop).isNotNull();
            assertThat(stop.path("data").path("reason").asString()).isEqualTo("declined");
            assertThat(aSocket.await(e -> is(e, "call.ended", id))).isNotNull();
            assertThat(bSocket.await(e -> is(e, "call.ended", id))).isNotNull();
        }
        var call = record(a, dm);
        assertThat(callId(call)).isEqualTo(callId);
        assertThat(call.path("answered").asBoolean()).isFalse();
        assertThat(call.path("endReason").asString()).isEqualTo("declined");
        assertThat(unread(a, dm)).isZero();
        assertThat(unread(b, dm)).isZero();
        assertThat(active(a, dm).status()).isEqualTo(204);
        var late = act(b, callId, "join");
        assertThat(late.status()).isEqualTo(410);
        assertThat(late.code()).isEqualTo("call_ended");
    }

    private static String callId(JsonNode call) {
        return call.path("callId").asString();
    }

    @Test
    void calleesInQuietHoursGetAQuietRing() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        // 全天免打扰：今天也在里面
        var saved = b.client().put("/api/notifications/settings", Map.of("quietEnabled", false, "quietFrom", "22:00",
            "quietTo", "08:00", "quietDaysEnabled", true, "quietDays", List.of(1, 2, 3, 4, 5, 6, 7), "timeZone", "UTC"));
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        try (var bSocket = StompTestClient.connect(port, b.client())) {
            var callId = startCall(a, dm);
            var ringing = bSocket.await(e -> is(e, "call.ringing", callId));
            assertThat(ringing).isNotNull();
            assertThat(ringing.path("data").path("quiet").asBoolean()).isTrue();
        }
    }

    @Test
    void callerLeavesBeforeAnswer() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        try (var bSocket = StompTestClient.connect(port, b.client())) {
            var callId = startCall(a, dm);
            assertThat(bSocket.await(e -> is(e, "call.ringing", callId))).isNotNull();

            assertThat(act(a, callId, "leave").status()).isEqualTo(204);

            var stop = bSocket.await(e -> is(e, "call.stopRinging", callId));
            assertThat(stop).isNotNull();
            assertThat(stop.path("data").path("reason").asString()).isEqualTo("cancelled");
            assertThat(bSocket.await(e -> is(e, "call.ended", callId))).isNotNull();
            assertThat(callEvents.stopped(callId)).anySatisfy(e ->
                assertThat(e.userIds()).containsExactly(UUID.fromString(b.id())));
        }
        var call = record(b, dm);
        assertThat(call.path("answered").asBoolean()).isFalse();
        assertThat(call.path("endReason").asString()).isEqualTo("cancelled");
        assertThat(unread(b, dm)).isEqualTo(1);
        assertThat(unread(a, dm)).isZero();
    }

    @Test
    void dmTimeoutIsMissed() {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var device = "fcm-" + UUID.randomUUID();
        assertThat(b.client().post("/api/notifications/devices",
            Map.of("provider", "fcm", "token", device, "appVersion", "0.1.0")).status()).isEqualTo(204);
        var callId = startCall(a, dm);

        clock.advance(Duration.ofSeconds(31));
        calls.sweep();

        assertThat(active(a, dm).status()).isEqualTo(204);
        var call = record(b, dm);
        assertThat(callId(call)).isEqualTo(callId);
        assertThat(call.path("answered").asBoolean()).isFalse();
        assertThat(call.path("endReason").asString()).isEqualTo("missed");
        assertThat(unread(b, dm)).isEqualTo(1);
        assertThat(unread(a, dm)).isZero();
        var push = native_.await(device, 2).stream().filter(s -> s.push().kind() == app.chat.notification.internal.NativePushSender.Kind.MESSAGE)
            .findFirst().orElseThrow().push();
        assertThat(push.data().get("body")).contains("未接来电");
    }

    @Test
    void answeredCallRecordsDuration() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = startCall(a, dm);
        assertThat(act(b, callId, "join").status()).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, a.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, b.id(), clock.instant())).isEqualTo(200);

        clock.advance(Duration.ofMinutes(12));
        calls.sweep();
        assertThat(active(a, dm).status()).as("有人真正进过房间的通话不会被清掉").isEqualTo(200);

        assertThat(act(a, callId, "leave").status()).isEqualTo(204);
        // 私聊接通后一方挂断，通话就结束；另一方随后的 leave 什么都不改
        assertThat(active(b, dm).status()).isEqualTo(204);
        assertThat(act(b, callId, "leave").status()).isEqualTo(204);

        var call = record(a, dm);
        assertThat(callId(call)).isEqualTo(callId);
        assertThat(call.path("answered").asBoolean()).isTrue();
        assertThat(call.path("endReason").asString()).isEqualTo("completed");
        assertThat(call.path("durationSeconds").asInt()).isEqualTo(720);
        assertThat(call.path("participantCount").asInt()).isEqualTo(2);
        assertThat(unread(a, dm)).isZero();
        assertThat(unread(b, dm)).isZero();
    }

    /** 私聊接通后谁挂断都结束，不留另一个人对着空房间；只写一条通话记录 */
    @Test
    void answeredDmEndsWhenEitherLeaves() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        String callId;
        try (var aSocket = StompTestClient.connect(port, a.client());
             var bSocket = StompTestClient.connect(port, b.client())) {
            var id = startCall(a, dm);
            callId = id;
            assertThat(act(b, id, "join").status()).isEqualTo(200);
            clock.advance(Duration.ofSeconds(40));

            assertThat(act(a, id, "leave").status()).isEqualTo(204);

            assertThat(aSocket.await(e -> is(e, "call.ended", id))).isNotNull();
            assertThat(bSocket.await(e -> is(e, "call.ended", id))).isNotNull();
        }
        assertThat(active(b, dm).status()).isEqualTo(204);
        assertThat(act(b, callId, "leave").status()).isEqualTo(204);
        var call = record(b, dm);
        assertThat(callId(call)).isEqualTo(callId);
        assertThat(call.path("answered").asBoolean()).isTrue();
        assertThat(call.path("endReason").asString()).isEqualTo("completed");
        assertThat(call.path("durationSeconds").asInt()).isEqualTo(40);
        assertThat(records(callId)).isEqualTo(1);
    }

    /** LiveKit 说被叫断开了：先等 30 秒，没回来才结束 */
    @Test
    void droppedDmEndsOnlyAfterWaiting() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = startCall(a, dm);
        assertThat(act(b, callId, "join").status()).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, a.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, b.id(), clock.instant())).isEqualTo(200);

        clock.advance(Duration.ofMinutes(2));
        assertThat(webhook("participant_left", callId, b.id(), clock.instant())).isEqualTo(200);
        clock.advance(Duration.ofSeconds(29));
        // 重复送来的 left 不会重新计时；同一个连接迟到的 joined 不算回来
        assertThat(webhook("participant_left", callId, b.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, b.id(), clock.instant())).isEqualTo(200);
        calls.sweep();
        assertThat(active(a, dm).json().path("participantIds").toString()).contains(a.id()).contains(b.id());
        assertThat(records(callId)).isZero();

        // 等多久记在数据库里，后端重启过也照样到点结束；问不到 LiveKit 也结束
        clock.advance(Duration.ofSeconds(1));
        calls.sweep();
        assertThat(active(a, dm).status()).isEqualTo(204);
        assertThat(record(a, dm).path("endReason").asString()).isEqualTo("completed");
        assertThat(webhook("participant_left", callId, a.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("room_finished", callId, null, clock.instant())).isEqualTo(200);
        assertThat(records(callId)).isEqualTo(1);
    }

    /** 网络闪断：LiveKit 先踢旧连接，再放同一个人的新连接进来，通话继续，断几次都一样 */
    @Test
    void droppedDmContinuesWhenHeComesBack() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = answeredDm(a, b, dm);
        for (int i = 1; i <= 3; i++) {
            clock.advance(Duration.ofSeconds(20));
            var at = clock.instant();
            var old = i == 1 ? "PA_" + b.id() : "PA_new" + (i - 1);
            assertThat(webhook("participant_left", callId, b.id(), at, "secret", old)).isEqualTo(200);
            assertThat(webhook("participant_joined", callId, b.id(), at, "secret", "PA_new" + i)).isEqualTo(200);
        }
        clock.advance(Duration.ofMinutes(5));
        calls.sweep();
        assertThat(active(a, dm).json().path("callId").asString()).isEqualTo(callId);

        assertThat(act(a, callId, "leave").status()).isEqualTo(204);
        assertThat(record(a, dm).path("durationSeconds").asInt()).isEqualTo(360);
        assertThat(records(callId)).isEqualTo(1);
    }

    /** 正在等断线的人时，另一方挂断：马上结束，不用等满 */
    @Test
    void otherSideHangsUpWhileWaiting() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = answeredDm(a, b, dm);
        assertThat(webhook("participant_left", callId, b.id(), clock.instant())).isEqualTo(200);
        clock.advance(Duration.ofSeconds(10));
        assertThat(act(a, callId, "leave").status()).isEqualTo(204);
        assertThat(active(b, dm).status()).isEqualTo(204);
        clock.advance(Duration.ofSeconds(30));
        calls.sweep();
        assertThat(records(callId)).isEqualTo(1);
    }

    /** 自己点挂断：LiveKit 的 left 先到也好，leave 一到就结束 */
    @Test
    void hangUpEndsAtOnceEvenIfTheWebhookCameFirst() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = answeredDm(a, b, dm);
        assertThat(webhook("participant_left", callId, b.id(), clock.instant())).isEqualTo(200);
        assertThat(act(b, callId, "leave").status()).isEqualTo(204);
        assertThat(active(a, dm).status()).isEqualTo(204);
        assertThat(records(callId)).isEqualTo(1);
    }

    /** 两边都断了：LiveKit 过 20 秒就关房间，这时还在等，不结束；都没回来才结束 */
    @Test
    void bothDroppedStillWaitsAfterTheRoomCloses() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = answeredDm(a, b, dm);
        assertThat(webhook("participant_left", callId, a.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("participant_left", callId, b.id(), clock.instant())).isEqualTo(200);
        clock.advance(Duration.ofSeconds(20));
        assertThat(webhook("room_finished", callId, null, clock.instant())).isEqualTo(200);
        assertThat(active(a, dm).status()).isEqualTo(200);
        clock.advance(Duration.ofSeconds(10));
        calls.sweep();
        assertThat(active(a, dm).status()).isEqualTo(204);
        assertThat(records(callId)).isEqualTo(1);
    }

    /** 他回来时后端正好在重启、漏了 joined：结束前问 LiveKit，人在里面就接着通话 */
    @Test
    void missedComebackIsFoundByAskingLiveKit() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = answeredDm(a, b, dm);
        assertThat(webhook("participant_left", callId, b.id(), clock.instant())).isEqualTo(200);
        liveKitRooms.setConnected(callId, Map.of(a.id(), "PA_" + a.id(), b.id(), "PA_back"));
        clock.advance(Duration.ofSeconds(40));
        calls.sweep();
        assertThat(active(a, dm).status()).isEqualTo(200);

        // 新连接再断，照样等、照样结束
        liveKitRooms.setConnected(callId, Map.of(a.id(), "PA_" + a.id()));
        assertThat(webhook("participant_left", callId, b.id(), clock.instant(), "secret", "PA_back")).isEqualTo(200);
        clock.advance(Duration.ofSeconds(30));
        calls.sweep();
        assertThat(active(a, dm).status()).isEqualTo(204);
    }

    /** 断线太久、入场券过期了要重新拿：拿到后再等一轮，连上了就继续 */
    @Test
    void newTicketRestartsTheWait() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = answeredDm(a, b, dm);
        assertThat(webhook("participant_left", callId, b.id(), clock.instant())).isEqualTo(200);
        clock.advance(Duration.ofSeconds(28));
        var again = act(b, callId, "join");
        assertThat(again.json().path("direct").asBoolean()).isTrue();
        clock.advance(Duration.ofSeconds(5));
        calls.sweep();
        assertThat(active(a, dm).status()).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, b.id(), clock.instant(), "secret", "PA_b2")).isEqualTo(200);
        clock.advance(Duration.ofMinutes(1));
        calls.sweep();
        assertThat(active(a, dm).status()).isEqualTo(200);
    }

    /** 小群里断线照旧马上算离开，别人继续 */
    @Test
    void droppedInGroupLeavesAtOnce() throws Exception {
        var a = person("Caller");
        var b = person("Bee");
        var c = person("Cee");
        var group = chat(a, b, c);
        var callId = startCall(a, group);
        var joined = act(b, callId, "join");
        assertThat(joined.json().path("direct").asBoolean()).isFalse();
        assertThat(webhook("participant_joined", callId, b.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("participant_left", callId, b.id(), clock.instant())).isEqualTo(200);
        assertThat(active(a, group).json().path("participantIds").toString()).contains(a.id()).doesNotContain(b.id());
    }

    /** 小群接通后有人走了，别人照常继续 */
    @Test
    void answeredGroupContinuesWhenOneLeaves() throws Exception {
        var a = person("Caller");
        var b = person("Bee");
        var c = person("Cee");
        var group = chat(a, b, c);
        var callId = startCall(a, group);
        assertThat(act(b, callId, "join").status()).isEqualTo(200);
        assertThat(act(c, callId, "join").status()).isEqualTo(200);

        assertThat(act(b, callId, "leave").status()).isEqualTo(204);

        var current = active(a, group);
        assertThat(current.status()).isEqualTo(200);
        assertThat(current.json().path("participantIds").toString()).contains(a.id()).contains(c.id())
            .doesNotContain(b.id());
        assertThat(records(callId)).isZero();
    }

    private int records(String callId) {
        return jdbc.sql("SELECT count(*) FROM messages WHERE call_info ->> 'callId' = :c")
            .param("c", callId).query(Integer.class).single();
    }

    @Test
    void groupCallContinuesAfterOneAnswers() throws Exception {
        var a = person("Caller");
        var b = person("Bee");
        var c = person("Cee");
        var group = chat(a, b, c);
        try (var cSocket = StompTestClient.connect(port, c.client())) {
            var callId = startCall(a, group);
            assertThat(callEvents.ringing(callId)).singleElement().satisfies(e ->
                assertThat(e.calleeIds()).containsExactlyInAnyOrder(UUID.fromString(b.id()), UUID.fromString(c.id())));
            assertThat(act(b, callId, "join").status()).isEqualTo(200);

            clock.advance(Duration.ofSeconds(31));
            calls.sweep();

            var stop = cSocket.await(e -> is(e, "call.stopRinging", callId));
            assertThat(stop).isNotNull();
            assertThat(stop.path("data").path("reason").asString()).isEqualTo("timeout");
            var current = active(a, group);
            assertThat(current.status()).isEqualTo(200);
            assertThat(current.json().path("callId").asString()).isEqualTo(callId);

            assertThat(act(c, callId, "join").status()).isEqualTo(200);
            for (var who : List.of(a, b, c)) {
                assertThat(act(who, callId, "leave").status()).isEqualTo(204);
            }
            assertThat(cSocket.await(e -> is(e, "call.ended", callId))).isNotNull();
        }
        var call = record(c, group);
        assertThat(call.path("answered").asBoolean()).isTrue();
        assertThat(call.path("participantCount").asInt()).isEqualTo(3);
        assertThat(unread(c, group)).isZero();
        assertThat(unread(b, group)).isZero();
    }

    @Test
    void channelMeetingDoesNotRing() throws Exception {
        var a = person("Host");
        var b = person("Member");
        var channel = channel(a, b);
        try (var bSocket = StompTestClient.connect(port, b.client())) {
            var res = start(a, channel, "video");
            assertThat(res.status()).as(res.body()).isEqualTo(200);
            assertThat(res.json().path("kind").asString()).isEqualTo("meeting");
            var callId = res.json().path("callId").asString();

            var seen = new ArrayList<String>();
            var updated = bSocket.await(e -> {
                seen.add(e.path("type").asString());
                return is(e, "call.updated", callId);
            });
            assertThat(updated).isNotNull();
            assertThat(updated.path("data").path("kind").asString()).isEqualTo("meeting");
            assertThat(updated.path("data").path("participantIds").toString()).contains(a.id());
            assertThat(bSocket.await(e -> "call.ringing".equals(e.path("type").asString()), 500)).isNull();
            assertThat(seen).doesNotContain("call.ringing");
            assertThat(callEvents.ringing(callId)).isEmpty();

            assertThat(act(a, callId, "leave").status()).isEqualTo(204);
        }
        var call = record(b, channel);
        assertThat(call.path("kind").asString()).isEqualTo("meeting");
        assertThat(unread(b, channel)).isZero();
    }

    /** 公告模式的频道：只有负责人能开会，开着的会谁都能进；会议记录照样写进频道（不是谁发的消息） */
    @Test
    void announcementChannelOnlyLeadersStartMeetingsButAnyoneJoins() {
        var leader = person("Leader");
        var member = person("Member");
        var channel = channel(leader, member);
        var on = leader.client().patch("/api/conversations/" + channel, Map.of("postPolicy", "leaders"));
        assertThat(on.status()).as(on.body()).isEqualTo(200);

        var denied = start(member, channel, "voice");
        assertThat(denied.status()).isEqualTo(403);
        assertThat(denied.code()).isEqualTo("announcement_only");
        assertThat(active(member, channel).status()).isEqualTo(204);

        var callId = startCall(leader, channel);
        // 会已经开着：成员点「开会」也是加入它
        var viaStart = start(member, channel, "voice");
        assertThat(viaStart.status()).as(viaStart.body()).isEqualTo(200);
        assertThat(viaStart.json().path("callId").asString()).isEqualTo(callId);
        assertThat(act(member, callId, "join").status()).isEqualTo(200);

        assertThat(act(member, callId, "leave").status()).isEqualTo(204);
        assertThat(act(leader, callId, "leave").status()).isEqualTo(204);
        var call = record(member, channel);
        assertThat(call.path("callId").asString()).isEqualTo(callId);
        assertThat(call.path("kind").asString()).isEqualTo("meeting");
    }

    @Test
    void secondStartJoinsExisting() {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = startCall(a, dm);

        var second = start(b, dm, "video");
        assertThat(second.status()).isEqualTo(200);
        assertThat(second.json().path("callId").asString()).isEqualTo(callId);
        assertThat(second.json().path("kind").asString()).isEqualTo("voice");
        assertThat(active(a, dm).json().path("participantIds").toString()).contains(a.id()).contains(b.id());
    }

    @Test
    void twentyFirstJoinIsRejected() {
        var host = person("Host");
        var others = new ArrayList<Person>();
        for (int i = 0; i < 20; i++) {
            others.add(person("P" + i));
        }
        var channel = channel(host, others.toArray(Person[]::new));
        var callId = startCall(host, channel);
        for (int i = 0; i < 19; i++) {
            var res = act(others.get(i), callId, "join");
            assertThat(res.status()).as("join %d: %s", i, res.body()).isEqualTo(200);
        }

        var full = act(others.get(19), callId, "join");
        assertThat(full.status()).isEqualTo(409);
        assertThat(full.code()).isEqualTo("call_full");
        // 已经在里面的人再拿一次入场券（比如换了设备）不算第 21 个
        assertThat(act(others.get(0), callId, "join").status()).isEqualTo(200);
    }

    @Test
    void webhookIsIdempotent() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = startCall(a, dm);
        var t0 = clock.instant();
        assertThat(act(b, callId, "join").status()).isEqualTo(200);

        // 同一个 joined 送两次
        assertThat(webhook("participant_joined", callId, a.id(), t0)).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, a.id(), t0)).isEqualTo(200);
        // B 的 left 比 joined 先到
        clock.advance(Duration.ofMinutes(5));
        assertThat(webhook("participant_left", callId, b.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, b.id(), t0)).isEqualTo(200);
        // 找不到的房间、签名不对
        assertThat(webhook("participant_joined", UUID.randomUUID().toString(), a.id(), t0)).isEqualTo(200);
        assertThat(webhook("participant_joined", "not-a-call", a.id(), t0)).isEqualTo(200);
        assertThat(webhook("participant_left", callId, a.id(), clock.instant(), "wrong-secret")).isEqualTo(401);

        // B 断开后等了 30 秒；他迟到的 joined 没让他回到通话里，通话结束
        clock.advance(Duration.ofSeconds(30));
        calls.sweep();
        assertThat(active(a, dm).status()).isEqualTo(204);
        int bSeconds = jdbc.sql("SELECT total_seconds FROM call_participants WHERE call_id = :c AND user_id = :u")
            .param("c", UUID.fromString(callId)).param("u", UUID.fromString(b.id())).query(Integer.class).single();
        assertThat(bSeconds).isEqualTo(300);

        clock.advance(Duration.ofMinutes(5));
        assertThat(webhook("participant_left", callId, a.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("participant_left", callId, a.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("room_finished", callId, null, clock.instant())).isEqualTo(200);

        assertThat(active(a, dm).status()).isEqualTo(204);
        var call = record(a, dm);
        assertThat(callId(call)).isEqualTo(callId);
        assertThat(call.path("answered").asBoolean()).isTrue();
        assertThat(call.path("durationSeconds").asInt()).isEqualTo(330);
        assertThat(call.path("participantCount").asInt()).isEqualTo(2);
        assertThat(records(callId)).isEqualTo(1);
    }

    @Test
    void sameIdentityReconnectLeftFirst() throws Exception {
        switchDevice(true);
    }

    @Test
    void sameIdentityReconnectJoinedFirst() throws Exception {
        switchDevice(false);
    }

    /**
     * B 在电脑上通话，又在手机上加入：LiveKit 用同一个 identity 放手机进来、把电脑踢掉，两个 webhook 先后不定。
     * 不管哪个先到，B 都还在通话里，通话继续；电脑那个连接迟到的消息不算。A 挂了才结束（私聊一方走就结束）。
     */
    private void switchDevice(boolean leftFirst) throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = startCall(a, dm);
        assertThat(act(b, callId, "join").status()).isEqualTo(200);
        var t0 = clock.instant();
        assertThat(webhook("participant_joined", callId, a.id(), t0, "secret", "PA_a")).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, b.id(), t0, "secret", "PA_laptop")).isEqualTo(200);

        clock.advance(Duration.ofMinutes(3));
        var t1 = clock.instant();
        // 手机来要入场券（B 已经在里面，只是再拿一张）
        assertThat(act(b, callId, "join").status()).isEqualTo(200);
        if (leftFirst) {
            assertThat(webhook("participant_left", callId, b.id(), t1, "secret", "PA_laptop")).isEqualTo(200);
            assertThat(webhook("participant_joined", callId, b.id(), t1, "secret", "PA_phone")).isEqualTo(200);
        } else {
            assertThat(webhook("participant_joined", callId, b.id(), t1, "secret", "PA_phone")).isEqualTo(200);
            assertThat(webhook("participant_left", callId, b.id(), t1, "secret", "PA_laptop")).isEqualTo(200);
        }
        assertThat(active(a, dm).json().path("participantIds").toString()).contains(a.id()).contains(b.id());

        // 电脑那个连接迟到的 joined、重复的 left 都不算：换设备不是离开，私聊照常继续
        clock.advance(Duration.ofMinutes(1));
        assertThat(webhook("participant_joined", callId, b.id(), t0, "secret", "PA_laptop")).isEqualTo(200);
        assertThat(webhook("participant_left", callId, b.id(), clock.instant(), "secret", "PA_laptop")).isEqualTo(200);
        var current = active(b, dm);
        assertThat(current.status()).isEqualTo(200);
        assertThat(current.json().path("participantIds").toString()).contains(a.id()).contains(b.id());

        // A 挂了：私聊结束
        clock.advance(Duration.ofMinutes(1));
        assertThat(act(a, callId, "leave").status()).isEqualTo(204);
        assertThat(active(b, dm).status()).isEqualTo(204);
        var call = record(a, dm);
        assertThat(callId(call)).isEqualTo(callId);
        assertThat(call.path("answered").asBoolean()).isTrue();
        assertThat(call.path("durationSeconds").asInt()).isEqualTo(300);
    }

    @Test
    void sweepEndsCallsNobodyJoined() {
        var a = person("Host");
        var b = person("Member");
        var channel = channel(a, b);
        var callId = startCall(a, channel);

        clock.advance(Duration.ofSeconds(61));
        calls.sweep();

        assertThat(active(a, channel).status()).isEqualTo(204);
        assertThat(callId(record(b, channel))).isEqualTo(callId);
        int open = jdbc.sql("SELECT count(*) FROM calls WHERE conversation_id = :c AND ended_at IS NULL")
            .param("c", UUID.fromString(channel)).query(Integer.class).single();
        assertThat(open).isZero();
        var late = act(b, callId, "join");
        assertThat(late.status()).isEqualTo(410);
    }
    // ---- 漏了 webhook 的通话：问 LiveKit 房间还有没有人 ----

    /** 私聊接通，两个人都连上了 LiveKit；之后的 left / room_finished 假装都丢了 */
    private String answeredDm(Person a, Person b, String dm) throws Exception {
        var callId = startCall(a, dm);
        assertThat(act(b, callId, "join").status()).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, a.id(), clock.instant())).isEqualTo(200);
        assertThat(webhook("participant_joined", callId, b.id(), clock.instant())).isEqualTo(200);
        return callId;
    }

    private int callRecords(String callId) {
        return jdbc.sql("SELECT count(*) FROM messages WHERE call_info ->> 'callId' = :c").param("c", callId)
            .query(Integer.class).single();
    }

    @Test
    void sweepEndsZombieCallWhenRoomIsEmpty() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = answeredDm(a, b, dm);

        clock.advance(Duration.ofMinutes(3));
        liveKitRooms.set(callId, 2);
        calls.sweep();
        assertThat(active(a, dm).status()).as("房间里还有人，通话照常").isEqualTo(200);

        clock.advance(Duration.ofSeconds(61));
        liveKitRooms.set(callId, 0);
        calls.sweep();
        assertThat(active(a, dm).status()).isEqualTo(204);
        var call = record(a, dm);
        assertThat(callId(call)).isEqualTo(callId);
        assertThat(call.path("answered").asBoolean()).isTrue();
        assertThat(call.path("endReason").asString()).isEqualTo("completed");

        clock.advance(Duration.ofSeconds(61));
        calls.sweep();
        assertThat(webhook("room_finished", callId, null, clock.instant())).isEqualTo(200);
        assertThat(callRecords(callId)).as("记录只写一次").isEqualTo(1);
    }

    @Test
    void startInConversationWithZombieEndsItAndRings() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var zombie = answeredDm(a, b, dm);

        clock.advance(Duration.ofMinutes(10));
        liveKitRooms.set(zombie, 0);
        var res = start(a, dm, "video");
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var fresh = res.json().path("callId").asString();

        assertThat(fresh).isNotEqualTo(zombie);
        assertThat(res.json().path("kind").asString()).isEqualTo("video");
        assertThat(callEvents.ringing(fresh)).as("对方要响").hasSize(1);
        assertThat(callRecords(zombie)).isEqualTo(1);
        assertThat(active(b, dm).json().path("callId").asString()).isEqualTo(fresh);
    }

    @Test
    void liveKitUnreachableEndsNothing() throws Exception {
        var a = person("Caller");
        var b = person("Callee");
        var dm = chat(a, b);
        var callId = answeredDm(a, b, dm);

        liveKitRooms.set(callId, 0);
        liveKitRooms.unreachable(true);
        clock.advance(Duration.ofMinutes(3));
        calls.sweep();
        assertThat(liveKitRooms.asked()).isPositive();
        assertThat(active(a, dm).json().path("callId").asString()).isEqualTo(callId);

        var again = start(b, dm, "voice");
        assertThat(again.json().path("callId").asString()).as("不知道房间情况时照旧加入已有的通话").isEqualTo(callId);
        assertThat(callRecords(callId)).isZero();
    }
}
