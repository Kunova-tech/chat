package app.chat.notification;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.notification.internal.NativePushSender.Kind;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.RecordingNativePushSender;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 安卓 App 的原生推送（FCM / 华为）：登记设备、新消息、别处读过后清通知（发送换成了 RecordingNativePushSender） */
class NativePushFlowTests extends IntegrationTest {

    @Autowired
    private RecordingNativePushSender native_;

    @Autowired
    private JdbcClient jdbc;

    record Pair(ApiClient admin, String adminId, ApiClient member, String memberId) {
    }

    private Pair pair() {
        var admin = signedUp(uniqueEmail("admin"), "Admin");
        var member = signedUp(uniqueEmail("member"), "Member");
        return new Pair(admin, me(admin), member, me(member));
    }

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    private static String token(String label) {
        return label + "-" + UUID.randomUUID();
    }

    private static void register(ApiClient client, String provider, String token) {
        var res = client.post("/api/notifications/devices", Map.of("provider", provider, "token", token, "appVersion", "0.1.0"));
        assertThat(res.status()).isEqualTo(204);
    }

    private static String dm(Pair p) {
        return p.admin().post("/api/chats", Map.of("userIds", List.of(p.memberId()))).json().path("id").asString();
    }

    private static long send(ApiClient client, String conversationId, String body) {
        var res = client.post("/api/conversations/" + conversationId + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", body, "mentionIds", List.of()));
        assertThat(res.status()).isEqualTo(201);
        return res.json().path("seq").asLong();
    }

    @Test
    void aDirectMessageReachesTheClosedApp() {
        var p = pair();
        var device = token("fcm");
        register(p.member(), "fcm", device);
        var conversation = dm(p);

        send(p.admin(), conversation, "在吗");

        var sent = native_.await(device, 1).getFirst();
        assertThat(sent.provider()).isEqualTo("fcm");
        assertThat(sent.push().kind()).isEqualTo(Kind.MESSAGE);
        assertThat(sent.push().urgent()).isTrue();
        assertThat(sent.push().collapseKey()).isEqualTo(conversation);
        var data = sent.push().data();
        assertThat(data).containsEntry("type", "message").containsEntry("title", "Admin").containsEntry("body", "在吗")
            .containsEntry("url", "/chat/c/" + conversation).containsEntry("conversationId", conversation)
            .containsEntry("mention", "false");
        assertThat(data.values()).doesNotContainNull();
    }

    @Test
    void readingElsewhereClearsThePhonesNotification() {
        var p = pair();
        var device = token("hms");
        register(p.member(), "hms", device);
        var conversation = dm(p);
        long seq = send(p.admin(), conversation, "在吗");
        native_.await(device, 1);

        // 在电脑上读完
        assertThat(p.member().post("/api/conversations/" + conversation + "/read", Map.of("seq", seq)).status()).isEqualTo(204);

        var read = native_.await(device, 2).get(1);
        assertThat(read.push().kind()).isEqualTo(Kind.READ);
        assertThat(read.push().urgent()).isFalse();
        assertThat(read.push().collapseKey()).isEqualTo("read-" + conversation);
        assertThat(read.push().data()).containsEntry("type", "read").containsEntry("conversationId", conversation)
            .containsEntry("seq", String.valueOf(seq));

        // 已读位置没往前走：不再发
        p.member().post("/api/conversations/" + conversation + "/read", Map.of("seq", seq));
        send(p.admin(), conversation, "flush");
        native_.await(device, 3);
        assertThat(native_.to(device).get(2).push().kind()).isEqualTo(Kind.MESSAGE);
    }

    @Test
    void aTokenMovesToWhoeverSignsInOnThatPhone() {
        var p = pair();
        var other = signedUp(uniqueEmail("other"), "Other");
        var device = token("fcm");
        register(p.member(), "fcm", device);
        // 同一台手机退出后换了 Other 登录（或者退出时没来得及删）
        register(other, "fcm", device);

        send(p.admin(), dm(p), "给 Member 的");
        var otherChat = p.admin().post("/api/chats", Map.of("userIds", List.of(me(other)))).json().path("id").asString();
        send(p.admin(), otherChat, "给 Other 的");

        var sent = native_.await(device, 1);
        pause(300);
        assertThat(native_.to(device)).hasSize(1);
        assertThat(sent.getFirst().push().data()).containsEntry("body", "给 Other 的");
    }

    @Test
    void removingADeviceStopsPushesAndOnlyTheOwnerCanRemoveIt() {
        var p = pair();
        var other = signedUp(uniqueEmail("other"), "Other");
        var device = token("fcm");
        register(p.member(), "fcm", device);

        // 别人删不掉
        assertThat(other.post("/api/notifications/devices/remove", Map.of("token", device)).status()).isEqualTo(204);
        var conversation = dm(p);
        send(p.admin(), conversation, "一");
        native_.await(device, 1);

        assertThat(p.member().post("/api/notifications/devices/remove", Map.of("token", device)).status()).isEqualTo(204);
        send(p.admin(), conversation, "二");
        var adminDevice = token("fcm");
        register(p.admin(), "fcm", adminDevice);
        send(p.member(), conversation, "flush");
        native_.await(adminDevice, 1);
        assertThat(native_.to(device)).hasSize(1);
    }

    @Test
    void goneTokensAreDeleted() {
        var p = pair();
        var dead = token("gone");
        var alive = token("fcm");
        register(p.member(), "fcm", dead);
        register(p.member(), "fcm", alive);
        var conversation = dm(p);

        send(p.admin(), conversation, "一");
        native_.await(alive, 1);
        assertThat(deviceCount(dead)).isZero();
        assertThat(deviceCount(alive)).isEqualTo(1);
    }

    @Test
    void registrationIsValidated() {
        var p = pair();
        assertThat(p.member().post("/api/notifications/devices", Map.of("provider", "wns", "token", "x")).status()).isEqualTo(400);
        // 苹果的 token 是十六进制，会放进发送地址里
        assertThat(p.member().post("/api/notifications/devices", Map.of("provider", "apns", "token", "x")).status()).isEqualTo(400);
        assertThat(p.member().post("/api/notifications/devices", Map.of("provider", "apns_voip", "token", "ab/cd" + "0".repeat(40)))
            .status()).isEqualTo(400);
        assertThat(p.member().post("/api/notifications/devices", Map.of("provider", "fcm", "token", "")).status()).isEqualTo(400);
        assertThat(p.member().post("/api/notifications/devices", Map.of("provider", "fcm", "token", "x".repeat(4097))).status())
            .isEqualTo(400);
        assertThat(client().post("/api/notifications/devices", Map.of("provider", "fcm", "token", "x")).status()).isEqualTo(401);
    }

    private static String appleToken() {
        return (UUID.randomUUID().toString() + UUID.randomUUID()).replace("-", "");
    }

    @Test
    void anIphoneRegistersTwoTokensWithTheSandboxFlag() {
        var p = pair();
        var normal = appleToken();
        var voip = appleToken();
        assertThat(p.member().post("/api/notifications/devices",
            Map.of("provider", "apns", "token", normal, "appVersion", "0.1.0", "sandbox", true)).status()).isEqualTo(204);
        assertThat(p.member().post("/api/notifications/devices", Map.of("provider", "apns_voip", "token", voip)).status())
            .isEqualTo(204);

        assertThat(sandbox(normal)).isTrue();
        assertThat(sandbox(voip)).isFalse();
        assertThat(provider(voip)).isEqualTo("apns_voip");

        // 再登记一次不带 sandbox：改回 false
        register(p.member(), "apns", normal);
        assertThat(sandbox(normal)).isFalse();

        // 两个 token 都收到推送，真正的网关按 provider 决定发不发（ApnsGatewayTests）
        send(p.admin(), dm(p), "在吗");
        assertThat(native_.await(normal, 1).getFirst().provider()).isEqualTo("apns");
        assertThat(native_.await(voip, 1).getFirst().provider()).isEqualTo("apns_voip");
    }

    @Test
    void callPushesCarryTheCalleesRingtone() {
        var p = pair();
        var device = token("fcm");
        register(p.member(), "fcm", device);
        p.member().put("/api/notifications/settings", Map.of("quietEnabled", false, "quietFrom", "22:00",
            "quietTo", "08:00", "quietDaysEnabled", false, "quietDays", List.of(6, 7), "timeZone", "UTC",
            "callSound", "soft"));

        startCall(p.admin(), dm(p), "voice");

        var data = native_.await(device, 1).getFirst().push().data();
        assertThat(data).containsEntry("callSound", "soft").doesNotContainKey("silent");
    }

    private boolean sandbox(String token) {
        return jdbc.sql("SELECT sandbox FROM native_push_devices WHERE token = :t").param("t", token).query(Boolean.class).single();
    }

    private String provider(String token) {
        return jdbc.sql("SELECT provider FROM native_push_devices WHERE token = :t").param("t", token).query(String.class).single();
    }

    @Test
    void theTestNotificationAlsoGoesToTheApp() {
        var p = pair();
        var device = token("fcm");
        register(p.member(), "fcm", device);

        var res = p.member().post("/api/notifications/test", Map.of());
        assertThat(res.json().path("sent").asInt()).isEqualTo(1);
        var data = native_.to(device).getFirst().push().data();
        assertThat(data).containsEntry("type", "message").containsEntry("url", "/profile");
    }

    private static String startCall(ApiClient caller, String conversationId, String kind) {
        var res = caller.post("/api/conversations/" + conversationId + "/calls", Map.of("kind", kind));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json().path("callId").asString();
    }

    @Test
    void callRingingPushesToCalleeDevices() {
        var p = pair();
        var device = token("fcm");
        register(p.member(), "fcm", device);
        var conversation = dm(p);

        var callId = startCall(p.admin(), conversation, "voice");

        var sent = native_.await(device, 1).getFirst();
        assertThat(sent.push().kind()).isEqualTo(Kind.CALL);
        assertThat(sent.push().urgent()).isTrue();
        assertThat(sent.push().collapseKey()).isEqualTo("call-" + callId);
        assertThat(sent.push().data()).containsEntry("type", "call").containsEntry("callId", callId)
            .containsEntry("conversationId", conversation).containsEntry("kind", "voice").containsEntry("callerName", "Admin")
            .containsEntry("url", "/chat/c/" + conversation);
        assertThat(sent.push().data().values()).doesNotContainNull();
    }

    @Test
    void answerSendsCallCancel() {
        var p = pair();
        var device = token("hms");
        register(p.member(), "hms", device);
        var callId = startCall(p.admin(), dm(p), "video");
        native_.await(device, 1);

        assertThat(p.member().post("/api/calls/" + callId + "/join", Map.of()).status()).isEqualTo(200);

        var cancel = native_.await(device, 2).stream().filter(s -> s.push().kind() == Kind.CALL_CANCEL).findFirst().orElseThrow();
        assertThat(cancel.push().urgent()).isTrue();
        assertThat(cancel.push().collapseKey()).isEqualTo("call-" + callId);
        assertThat(cancel.push().data()).containsEntry("type", "call_cancel").containsEntry("callId", callId);
    }

    @Test
    void callCancelNeverOvertakesTheCall() {
        for (int i = 0; i < 5; i++) {
            var p = pair();
            var device = token("fcm");
            register(p.member(), "fcm", device);
            var callId = startCall(p.admin(), dm(p), "voice");
            // 马上接听，不等来电推送发出去
            assertThat(p.member().post("/api/calls/" + callId + "/join", Map.of()).status()).isEqualTo(200);

            var sent = native_.await(device, 2).stream().filter(s -> s.push().kind() != Kind.MESSAGE).toList();
            assertThat(sent.stream().map(s -> s.push().kind())).containsExactly(Kind.CALL, Kind.CALL_CANCEL);
        }
    }

    @Test
    void meetingSendsNoNativePush() {
        var p = pair();
        var device = token("fcm");
        register(p.member(), "fcm", device);
        var team = createTeam("Meet team", p.admin(), p.member());
        String channel = null;
        for (var c : p.admin().get("/api/teams/" + team + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                channel = c.path("id").asString();
            }
        }
        startCall(p.admin(), channel, "video");
        // 再发一条私聊消息当栅栏：它的推送到了，开会的事件也已经处理过了
        send(p.admin(), dm(p), "flush");
        native_.await(device, 1);
        pause(300);
        assertThat(native_.to(device)).noneMatch(s -> s.push().kind() == Kind.CALL || s.push().kind() == Kind.CALL_CANCEL);
    }

    @Test
    void quietHoursDoNotBlockCalls() {
        var p = pair();
        var device = token("fcm");
        register(p.member(), "fcm", device);
        var format = java.time.format.DateTimeFormatter.ofPattern("HH:mm");
        var now = java.time.LocalTime.now(java.time.ZoneOffset.UTC);
        p.member().put("/api/notifications/settings", Map.of("quietEnabled", true,
            "quietFrom", now.minusHours(1).format(format), "quietTo", now.plusHours(1).format(format),
            "quietDaysEnabled", false, "quietDays", List.of(6, 7), "timeZone", "UTC"));

        startCall(p.admin(), dm(p), "voice");

        // 来电照样推，但不响
        var sent = native_.await(device, 1).getFirst();
        assertThat(sent.push().kind()).isEqualTo(Kind.CALL);
        assertThat(sent.push().data()).containsEntry("silent", "true");
    }

    @Test
    void callsRingOutLoudUnlessTheRingtoneIsOff() {
        // 默认：响
        var loud = pair();
        var loudDevice = token("fcm");
        register(loud.member(), "fcm", loudDevice);
        startCall(loud.admin(), dm(loud), "voice");
        assertThat(native_.await(loudDevice, 1).getFirst().push().data()).doesNotContainKey("silent")
            .containsEntry("callSound", "classic");

        // 另一个人把来电铃声关了：不响
        var hushed = pair();
        var hushedDevice = token("fcm");
        register(hushed.member(), "fcm", hushedDevice);
        hushed.member().put("/api/notifications/settings", Map.of("quietEnabled", false, "quietFrom", "22:00",
            "quietTo", "08:00", "quietDaysEnabled", false, "quietDays", List.of(6, 7), "timeZone", "UTC",
            "callSound", "off"));
        startCall(hushed.admin(), dm(hushed), "voice");
        var sent = native_.await(hushedDevice, 1).getFirst();
        assertThat(sent.push().kind()).isEqualTo(Kind.CALL);
        assertThat(sent.push().data()).containsEntry("silent", "true").containsEntry("callSound", "off");
    }

    @Test
    void messagePushesCarryTheChosenSound() {
        var p = pair();
        var device = token("fcm");
        register(p.member(), "fcm", device);
        send(p.admin(), dm(p), "在吗");
        assertThat(native_.await(device, 1).getFirst().push().data()).containsEntry("sound", "chime");
    }

    private static void pause(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private int deviceCount(String token) {
        return jdbc.sql("SELECT count(*) FROM native_push_devices WHERE token = :t").param("t", token).query(Integer.class).single();
    }
}
