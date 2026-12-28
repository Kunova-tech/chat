package app.chat.notification;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.conversation.CallRecords;
import app.chat.realtime.Presence;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.time.LocalTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/** 冲刺 4 验收：关掉页面也能收到 @ 通知（推送服务换成了 RecordingPushGateway） */
class NotificationFlowTests extends IntegrationTest {

    record Team(String id, ApiClient admin, String adminId, ApiClient member, String memberId, String general) {
    }

    private Team team() {
        var admin = signedUp(uniqueEmail("admin"), "Admin");
        var member = signedUp(uniqueEmail("member"), "Member");
        var teamId = createTeam("Push", admin, member);
        String general = null;
        for (var c : admin.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                general = c.path("id").asString();
            }
        }
        return new Team(teamId, admin, me(admin), member, me(member), general);
    }

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    /** 像浏览器 pushManager.subscribe() 一样订阅，返回订阅地址 */
    private static String subscribe(ApiClient client, String host) throws Exception {
        var endpoint = "https://" + host + "/fcm/send/" + UUID.randomUUID();
        subscribeAt(client, endpoint);
        return endpoint;
    }

    private static String dm(Team t) {
        return t.admin().post("/api/chats", Map.of("userIds", List.of(t.memberId())))
            .json().path("id").asString();
    }

    private static void send(ApiClient client, String conversationId, String body, List<String> mentionIds) {
        var res = client.post("/api/conversations/" + conversationId + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", body, "mentionIds", mentionIds));
        assertThat(res.status()).isEqualTo(201);
    }

    /** 再发一条一定会推送的私聊，等它到了，之前那条要是该推送也早就到了 */
    private void flush(Team t, String endpoint, int expected) {
        send(t.admin(), dm(t), "flush", List.of());
        pushes.await(endpoint, expected);
        assertThat(pushes.to(endpoint)).hasSize(expected);
    }

    @Autowired
    private CallRecords callRecords;

    private void callRecord(Team t, String conversation, boolean answered, Set<UUID> missed) {
        callRecords.record(new CallRecords.CallRecord(UUID.fromString(conversation), UUID.randomUUID(),
            UUID.fromString(t.adminId()), "voice", answered, answered ? "completed" : "missed", answered ? 30 : 0, 2,
            missed));
    }

    @Test
    void missedCallPushSaysMissedCall() throws Exception {
        var t = team();
        var memberDevice = subscribe(t.member(), "fcm.googleapis.com");
        var adminDevice = subscribe(t.admin(), "updates.push.services.mozilla.com");
        var conversation = dm(t);

        callRecord(t, conversation, false, Set.of(UUID.fromString(t.memberId())));
        var push = pushes.await(memberDevice, 1).getFirst();
        assertThat(push.payload().path("title").asString()).isEqualTo("Admin");
        assertThat(push.payload().path("body").asString()).isEqualTo("未接来电");

        t.member().patch("/api/me", Map.of("locale", "en"));
        callRecord(t, conversation, false, Set.of(UUID.fromString(t.memberId())));
        var second = pushes.await(memberDevice, 2).get(1);
        assertThat(second.payload().path("body").asString()).isEqualTo("Missed call");
        // 打电话的人自己不收
        assertThat(pushes.to(adminDevice)).isEmpty();
    }

    @Test
    void incomingCallSendsWebPush() throws Exception {
        var t = team();
        var memberDevice = subscribe(t.member(), "web.push.apple.com");
        var adminDevice = subscribe(t.admin(), "updates.push.services.mozilla.com");
        var conversation = dm(t);

        var res = t.admin().post("/api/conversations/" + conversation + "/calls", Map.of("kind", "video"));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var callId = res.json().path("callId").asString();

        var push = pushes.await(memberDevice, 1).getFirst();
        assertThat(push.urgent()).isTrue();
        assertThat(push.payload().path("type").asString()).isEqualTo("call");
        assertThat(push.payload().path("title").asString()).isEqualTo("Admin 来电");
        assertThat(push.payload().path("body").asString()).isEqualTo("视频通话");
        assertThat(push.payload().path("callId").asString()).isEqualTo(callId);
        // tag 和消息推送一样是会话 id：没接时「未接来电」的推送会换掉它
        assertThat(push.payload().path("tag").asString()).isEqualTo(conversation);
        assertThat(push.payload().path("url").asString()).isEqualTo("/chat/c/" + conversation);
        assertThat(push.payload().path("sound").asString()).isEqualTo("default");
        // 主叫自己不收
        assertThat(pushes.to(adminDevice)).isEmpty();
    }

    /** iPhone 网页版锁屏时一条推送只响一声：没接之前隔几秒再发，接了、挂了就停。别的浏览器只发一条 */
    @Test
    void theIphoneKeepsBeingRemindedUntilTheCallStops() throws Exception {
        var t = team();
        var iphone = subscribe(t.member(), "web.push.apple.com");
        var browser = subscribe(t.member(), "fcm.googleapis.com");
        var res = t.admin().post("/api/conversations/" + dm(t) + "/calls", Map.of("kind", "voice"));
        var callId = res.json().path("callId").asString();
        pushes.await(iphone, 1);
        Thread.sleep(3000);
        var again = pushes.await(iphone, 2).get(1);
        assertThat(again.payload().path("type").asString()).isEqualTo("call");
        assertThat(again.payload().path("callId").asString()).isEqualTo(callId);

        assertThat(t.member().post("/api/calls/" + callId + "/decline", Map.of()).status()).isLessThan(300);
        Thread.sleep(500);
        long calls = calls(iphone);
        Thread.sleep(6000);
        assertThat(calls(iphone)).isEqualTo(calls);
        assertThat(calls(browser)).isEqualTo(1);
    }

    private long calls(String endpoint) {
        return pushes.to(endpoint).stream().filter(p -> "call".equals(p.payload().path("type").asString())).count();
    }

    @Test
    void answeredCallSendsNoPush() throws Exception {
        var t = team();
        var memberDevice = subscribe(t.member(), "fcm.googleapis.com");
        var adminDevice = subscribe(t.admin(), "updates.push.services.mozilla.com");

        callRecord(t, dm(t), true, Set.of());
        // 再发一条一定会推送的私聊，等它到了，之前那条要是该推送也早就到了
        flush(t, memberDevice, 1);
        assertThat(pushes.to(adminDevice)).isEmpty();
    }

    @Test
    void channelMessagesReachTheClosedBrowser() throws Exception {
        var t = team();
        var endpoint = subscribe(t.member(), "fcm.googleapis.com");

        send(t.admin(), t.general(), "大家好", List.of());
        send(t.admin(), t.general(), "@Member 看一下设计稿", List.of(t.memberId()));

        // 频道的普通消息也推送，只是不加急；@我 的加急
        var both = pushes.await(endpoint, 2);
        var plain = both.stream().filter(p -> "大家好".equals(p.payload().path("body").asString())).findFirst().orElseThrow();
        assertThat(plain.urgent()).isFalse();
        var push = both.stream().filter(p -> p != plain).findFirst().orElseThrow();
        assertThat(push.payload().path("title").asString()).isEqualTo("Admin 提到了你 · #综合");
        assertThat(push.payload().path("body").asString()).isEqualTo("@Member 看一下设计稿");
        assertThat(push.payload().path("url").asString()).isEqualTo("/t/" + t.id() + "/c/" + t.general());
        assertThat(push.urgent()).isTrue();
        assertThat(push.topic()).isEqualTo(t.general().replace("-", ""));
    }

    /** 编辑了消息也提醒（浏览器推送和 notification 事件）；没改内容、编辑的人自己、自己删掉了那条的人不提醒 */
    @Test
    void editingAMessageNotifiesTheOthersAgain() throws Exception {
        var t = team();
        var endpoint = subscribe(t.member(), "fcm.googleapis.com");
        var own = subscribe(t.admin(), "updates.push.services.mozilla.com");
        var chat = dm(t);
        var posted = t.admin().post("/api/conversations/" + chat + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "三点开会", "mentionIds", List.of()));
        var path = "/api/messages/" + posted.json().path("id").asString();
        pushes.await(endpoint, 1);

        // 读过了的消息被编辑，照样提醒
        t.member().post("/api/conversations/" + chat + "/read", Map.of("seq", posted.json().path("seq").asLong()));
        try (var socket = StompTestClient.connect(port, t.member())) {
            assertThat(t.admin().patch(path, Map.of("body", "四点开会")).status()).isEqualTo(200);
            var data = socket.await("notification").path("data");
            assertThat(data.path("title").asString()).isEqualTo("Admin 编辑了消息");
            assertThat(data.path("body").asString()).isEqualTo("四点开会");
            assertThat(data.path("edited").asBoolean()).isTrue();
        }
        assertThat(pushes.await(endpoint, 2).get(1).payload().path("body").asString()).isEqualTo("四点开会");

        // 内容没变：不提醒
        assertThat(t.admin().patch(path, Map.of("body", "四点开会")).status()).isEqualTo(200);
        flush(t, endpoint, 3);
        // 自己删掉了那条：再编辑也不提醒
        assertThat(t.member().post("/api/messages/hide", Map.of("messageIds",
            List.of(posted.json().path("id").asString()))).status()).isLessThan(300);
        assertThat(t.admin().patch(path, Map.of("body", "五点开会")).status()).isEqualTo(200);
        Thread.sleep(1000);
        flush(t, endpoint, 4);
        assertThat(pushes.to(own)).isEmpty();
    }

    @Test
    void aChannelSetToMentionsOnlyPushesOnlyMentions() throws Exception {
        var t = team();
        var endpoint = subscribe(t.member(), "fcm.googleapis.com");
        assertThat(t.member().put("/api/conversations/" + t.general() + "/notifications", Map.of("level", "mentions"))
            .status()).isEqualTo(200);

        send(t.admin(), t.general(), "大家好", List.of());
        send(t.admin(), t.general(), "@Member 看一下设计稿", List.of(t.memberId()));
        assertThat(pushes.await(endpoint, 1).getFirst().payload().path("body").asString()).isEqualTo("@Member 看一下设计稿");
        // 没有 @ 的那条没推送
        flush(t, endpoint, 2);
    }

    /** 冲刺 5：桌面版没有浏览器推送，靠 WebSocket 上的 notification 事件弹系统通知，规则和浏览器推送一样 */
    @Test
    void theDesktopAppGetsANotificationEventOverTheWebSocket() throws Exception {
        var t = team();
        try (var memberSocket = StompTestClient.connect(port, t.member());
             var adminSocket = StompTestClient.connect(port, t.admin())) {
            send(t.admin(), t.general(), "大家好", List.of());
            send(t.admin(), t.general(), "@Member 看一下设计稿", List.of(t.memberId()));

            // 频道的普通消息也提醒
            var plain = memberSocket.await("notification");
            assertThat(plain.path("data").path("body").asString()).isEqualTo("大家好");
            assertThat(plain.path("data").path("mention").asBoolean()).isFalse();

            var event = memberSocket.await("notification");
            assertThat(event.path("conversationId").asString()).isEqualTo(t.general());
            var data = event.path("data");
            assertThat(data.path("title").asString()).isEqualTo("Admin 提到了你 · #综合");
            assertThat(data.path("body").asString()).isEqualTo("@Member 看一下设计稿");
            assertThat(data.path("url").asString()).isEqualTo("/t/" + t.id() + "/c/" + t.general());
            assertThat(data.path("mention").asBoolean()).isTrue();

            // 私聊也提醒；发消息的人自己不收
            send(t.admin(), dm(t), "在吗", List.of());
            var next = memberSocket.await("notification");
            assertThat(next.path("data").path("body").asString()).isEqualTo("在吗");
            assertThat(next.path("data").path("mention").asBoolean()).isFalse();
            assertThat(adminSocket.await(e -> "notification".equals(e.path("type").asString()), 500)).isNull();
        }
    }

    @Autowired
    private Presence presence;

    /**
     * 桌面版连着时不发浏览器推送：同一台电脑上会弹两条，点浏览器那条会另开一个 Chat 窗口（用户报的问题）。
     * 只开着网页不算，照发；桌面版断开以后也照发
     */
    @Test
    void noBrowserPushWhileTheDesktopAppIsConnected() throws Exception {
        var t = team();
        var endpoint = subscribe(t.member(), "fcm.googleapis.com");
        var iphone = subscribe(t.member(), "web.push.apple.com");
        var chat = dm(t);
        try (var page = StompTestClient.connect(port, t.member())) {
            send(t.admin(), chat, "网页开着", List.of());
            assertThat(pushes.await(endpoint, 1).getLast().payload().path("body").asString()).isEqualTo("网页开着");
        }
        try (var desktop = StompTestClient.connectDesktop(port, t.member())) {
            send(t.admin(), chat, "桌面版开着", List.of());
            assertThat(desktop.await("notification").path("data").path("body").asString()).isEqualTo("桌面版开着");
        }
        var member = UUID.fromString(t.memberId());
        for (int i = 0; i < 50 && presence.isOnline(member); i++) {
            Thread.sleep(100);
        }
        assertThat(presence.isOnline(member)).isFalse();

        send(t.admin(), chat, "桌面版关了", List.of());
        var sent = pushes.await(endpoint, 2);
        assertThat(sent).extracting(s -> s.payload().path("body").asString()).containsExactly("网页开着", "桌面版关了");
        // iPhone 是另一台设备：电脑上开着桌面版也照样收到
        assertThat(pushes.await(iphone, 3)).extracting(s -> s.payload().path("body").asString())
            .containsExactly("网页开着", "桌面版开着", "桌面版关了");
    }

    private void look(StompTestClient socket, Team t, String conversation, long seq) throws InterruptedException {
        var report = new java.util.HashMap<String, Object>();
        report.put("away", false);
        report.put("viewing", conversation);
        report.put("seq", seq);
        socket.send("/app/presence", report);
        var member = Set.of(UUID.fromString(t.memberId()));
        for (int i = 0; i < 50; i++) {
            if (conversation == null || !presence.viewingAmong(member, UUID.fromString(conversation)).isEmpty()) {
                return;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("the server does not know the conversation is open");
    }

    /** 在一台设备上正看着这个会话：别的设备（iPhone、桌面版）都不提醒；别的会话照常。读过了，之后也不补 */
    @Test
    void noDeviceIsNotifiedWhileTheConversationIsOnScreenSomewhere() throws Exception {
        var t = team();
        var iphone = subscribe(t.member(), "web.push.apple.com");
        var chat = dm(t);
        try (var phone = StompTestClient.connect(port, t.member());
             var desktop = StompTestClient.connectDesktop(port, t.member())) {
            look(phone, t, chat, 1);
            var posted = t.admin().post("/api/conversations/" + chat + "/messages", Map.of(
                "clientMsgId", UUID.randomUUID().toString(), "body", "正看着", "mentionIds", List.of()));
            t.member().post("/api/conversations/" + chat + "/read", Map.of("seq", posted.json().path("seq").asLong()));
            send(t.admin(), t.general(), "别的会话", List.of());

            assertThat(desktop.await("notification").path("data").path("body").asString()).isEqualTo("别的会话");
            assertThat(pushes.await(iphone, 1).getFirst().payload().path("body").asString()).isEqualTo("别的会话");
            look(phone, t, null, 2);
            Thread.sleep(3000);
            assertThat(pushes.to(iphone)).hasSize(1);
        }
    }

    /** 说着「正在看」却突然断了、消息没读到：过一会儿补上提醒，不漏 */
    @Test
    void anUnreadMessageIsNotifiedLaterWhenTheViewerVanished() throws Exception {
        var t = team();
        var iphone = subscribe(t.member(), "web.push.apple.com");
        var chat = dm(t);
        try (var phone = StompTestClient.connect(port, t.member())) {
            look(phone, t, chat, 1);
            send(t.admin(), chat, "断网前", List.of());
            Thread.sleep(1000);
            assertThat(pushes.to(iphone)).isEmpty();
        }
        assertThat(pushes.await(iphone, 1).getFirst().payload().path("body").asString()).isEqualTo("断网前");
    }

    /** 桌面版断线（节能模式、睡眠）期间的通知：重新连上后用 /api/notifications/recent 补拉，读过的会话不再补 */
    @Test
    void aDesktopThatWasOfflineCatchesUpOnMissedNotifications() throws Exception {
        var t = team();
        long start = t.member().get("/api/notifications/recent").json().path("latest").asLong();
        assertThat(t.member().get("/api/notifications/recent").json().path("items").size()).isZero();

        // 成员没连着 WebSocket（断线了），这时来了一条私聊
        var chat = dm(t);
        var posted = t.admin().post("/api/conversations/" + chat + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "节能模式下发的", "mentionIds", List.of()));
        assertThat(posted.status()).isEqualTo(201);

        var items = awaitRecent(t.member(), start, 1);
        var item = items.get(0);
        assertThat(item.path("body").asString()).isEqualTo("节能模式下发的");
        assertThat(item.path("url").asString()).isEqualTo("/chat/c/" + chat);
        assertThat(item.path("noticeId").asLong()).isGreaterThan(start);
        // 发消息的人自己没有
        assertThat(t.admin().get("/api/notifications/recent?after=" + start).json().path("items").size()).isZero();
        // 已经拿到过的号之后就没有了
        var seen = item.path("noticeId").asLong();
        assertThat(t.member().get("/api/notifications/recent?after=" + seen).json().path("items").size()).isZero();

        // 在别的设备上读过了：不再补弹
        long seq = posted.json().path("seq").asLong();
        assertThat(t.member().post("/api/conversations/" + chat + "/read", Map.of("seq", seq)).status()).isEqualTo(204);
        assertThat(t.member().get("/api/notifications/recent?after=" + start).json().path("items").size()).isZero();
    }

    private static tools.jackson.databind.JsonNode post(ApiClient from, String chat, String body) {
        var res = from.post("/api/conversations/" + chat + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", body, "mentionIds", List.of()));
        assertThat(res.status()).isEqualTo(201);
        return res.json();
    }

    @Test
    void aRecalledMessageIsNotCaughtUp() throws Exception {
        var t = team();
        long start = t.member().get("/api/notifications/recent").json().path("latest").asLong();
        var chat = dm(t);
        var recalled = post(t.admin(), chat, "发错了").path("id").asString();
        post(t.admin(), chat, "这条留着");
        awaitRecent(t.member(), start, 2);
        assertThat(t.admin().delete("/api/messages/" + recalled).status()).isLessThan(300);
        var left = t.member().get("/api/notifications/recent?after=" + start);
        assertThat(left.body()).doesNotContain("发错了");
        assertThat(left.json().path("items").size()).isEqualTo(1);
    }

    @Test
    void readingOnlyTheFirstMessageKeepsTheNoticeOfTheSecond() throws Exception {
        var t = team();
        long start = t.member().get("/api/notifications/recent").json().path("latest").asLong();
        var chat = dm(t);
        long first = post(t.admin(), chat, "第一条").path("seq").asLong();
        post(t.admin(), chat, "第二条");
        awaitRecent(t.member(), start, 2);
        assertThat(t.member().post("/api/conversations/" + chat + "/read", Map.of("seq", first)).status()).isEqualTo(204);
        var left = t.member().get("/api/notifications/recent?after=" + start).json().path("items");
        assertThat(left.size()).isEqualTo(1);
        assertThat(left.get(0).path("body").asString()).isEqualTo("第二条");
    }

    /** 因为正看着没发的，到点再发之前撤回了：哪台设备都收不到原文 */
    @Test
    void aMessageRecalledWhileItsNotificationIsHeldBackIsNeverSent() throws Exception {
        var t = team();
        var iphone = subscribe(t.member(), "web.push.apple.com");
        var chat = dm(t);
        String id;
        try (var phone = StompTestClient.connect(port, t.member())) {
            look(phone, t, chat, 1);
            id = post(t.admin(), chat, "发错了").path("id").asString();
            assertThat(t.admin().delete("/api/messages/" + id).status()).isLessThan(300);
        }
        Thread.sleep(3500); // 测试里压 2 秒
        assertThat(pushes.to(iphone)).isEmpty();
    }

    /** 推送在单独的线程里发：等到补拉的列表里有 expected 条 */
    private static List<tools.jackson.databind.JsonNode> awaitRecent(ApiClient client, long after, int expected)
        throws InterruptedException {
        for (int i = 0; i < 50; i++) {
            var items = client.get("/api/notifications/recent?after=" + after).json().path("items");
            if (items.size() >= expected) {
                var list = new java.util.ArrayList<tools.jackson.databind.JsonNode>();
                items.forEach(list::add);
                return list;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("no missed notifications");
    }

    @Test
    void browserPushesCarryTheUnreadTotalForTheIconBadge() throws Exception {
        var t = team();
        var memberDevice = subscribe(t.member(), "web.push.apple.com");
        var conversation = dm(t);

        send(t.admin(), conversation, "一", List.of());
        assertThat(pushes.await(memberDevice, 1).getLast().payload().path("badge").asLong()).isEqualTo(1);
        send(t.admin(), t.general(), "频道里一条", List.of());
        assertThat(pushes.await(memberDevice, 2).getLast().payload().path("badge").asLong()).isEqualTo(2);

        // 设成「不通知」的频道不算进角标，和网页、桌面版一样
        var muted = t.member().put("/api/conversations/" + t.general() + "/notifications", Map.of("level", "none"));
        assertThat(muted.status()).isEqualTo(200);
        send(t.admin(), conversation, "二", List.of());
        assertThat(pushes.await(memberDevice, 3).getLast().payload().path("badge").asLong()).isEqualTo(2);
    }

    @Test
    void directMessagesNotifyButNotTheSenderAndNotWhenMuted() throws Exception {
        var t = team();
        var memberDevice = subscribe(t.member(), "wns2-by3p.notify.windows.com");
        var adminDevice = subscribe(t.admin(), "updates.push.services.mozilla.com");
        var conversation = dm(t);

        send(t.admin(), conversation, "在吗", List.of());
        var push = pushes.await(memberDevice, 1).getFirst();
        assertThat(push.payload().path("title").asString()).isEqualTo("Admin");
        assertThat(push.payload().path("body").asString()).isEqualTo("在吗");
        assertThat(pushes.to(adminDevice)).isEmpty();

        var muted = t.member().put("/api/conversations/" + conversation + "/notifications", Map.of("level", "none"));
        assertThat(muted.status()).isEqualTo(200);
        assertThat(muted.json().path("notifyLevel").asString()).isEqualTo("none");
        send(t.admin(), conversation, "还在吗", List.of());
        // 另一边的私聊（admin 收）确认后台线程已经处理过
        send(t.member(), conversation, "flush", List.of());
        pushes.await(adminDevice, 1);
        Thread.sleep(200);
        assertThat(pushes.to(memberDevice)).hasSize(1);

        var invalid = t.member().put("/api/conversations/" + conversation + "/notifications", Map.of("level", "loud"));
        assertThat(invalid.status()).isEqualTo(400);
    }

    /** 自己把状态设成「请勿打扰」（像 Teams）：和免打扰时间一样不推，设回在线又推 */
    @Test
    void doNotDisturbStatusHoldsBackPushes() throws Exception {
        var t = team();
        var endpoint = subscribe(t.member(), "fcm.googleapis.com");
        assertThat(t.member().put("/api/me/presence", Map.of("status", "dnd")).status()).isEqualTo(200);

        send(t.admin(), dm(t), "请勿打扰时", List.of());
        Thread.sleep(500);
        assertThat(pushes.to(endpoint)).isEmpty();

        t.member().put("/api/me/presence", Map.of("status", "auto"));
        send(t.admin(), dm(t), "回来了", List.of());
        assertThat(pushes.await(endpoint, 1).getFirst().payload().path("body").asString()).isEqualTo("回来了");
    }

    @Test
    void quietHoursHoldBackPushes() throws Exception {
        var t = team();
        var endpoint = subscribe(t.member(), "fcm.googleapis.com");
        var now = LocalTime.now(ZoneOffset.UTC);
        var format = DateTimeFormatter.ofPattern("HH:mm");
        var saved = t.member().put("/api/notifications/settings", Map.of("quietEnabled", true,
            "quietFrom", now.minusHours(1).format(format), "quietTo", now.plusHours(1).format(format),
            "quietDaysEnabled", false, "quietDays", List.of(6, 7), "timeZone", "UTC"));
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        assertThat(t.member().get("/api/notifications/settings").json().path("quietEnabled").asBoolean()).isTrue();

        send(t.admin(), dm(t), "深夜打扰", List.of());
        Thread.sleep(500);
        assertThat(pushes.to(endpoint)).isEmpty();

        t.member().put("/api/notifications/settings", Map.of("quietEnabled", false, "quietFrom", "22:00",
            "quietTo", "08:00", "quietDaysEnabled", false, "quietDays", List.of(6, 7), "timeZone", "UTC"));
        send(t.admin(), dm(t), "白天", List.of());
        assertThat(pushes.await(endpoint, 1).getFirst().payload().path("body").asString()).isEqualTo("白天");
    }

    @Test
    void focusTimeThatMutesNotificationsHoldsBackPushes() throws Exception {
        var t = team();
        var endpoint = subscribe(t.member(), "fcm.googleapis.com");
        // 推送按真的时钟算，专注时间要盖住真的「现在」
        var now = java.time.Instant.now();
        var focus = new java.util.HashMap<String, Object>();
        focus.put("kind", "focus");
        focus.put("title", "写方案");
        focus.put("start", now.minusSeconds(3600).toString());
        focus.put("end", now.plusSeconds(3600).toString());
        focus.put("allDay", false);
        focus.put("timeZone", "UTC");
        focus.put("muteNotifications", true);
        var created = t.member().post("/api/calendar/events", focus);
        assertThat(created.status()).as(created.body()).isEqualTo(201);

        send(t.admin(), dm(t), "专注时打扰", List.of());
        Thread.sleep(500);
        assertThat(pushes.to(endpoint)).isEmpty();

        // 专注时间删了就照常推送
        t.member().delete("/api/calendar/events/" + created.json().path("eventId").asString());
        send(t.admin(), dm(t), "专注完了", List.of());
        assertThat(pushes.await(endpoint, 1).getFirst().payload().path("body").asString()).isEqualTo("专注完了");
    }

    @Test
    void settingsHaveDefaultsAndAreValidated() {
        var t = team();
        var defaults = t.member().get("/api/notifications/settings").json();
        assertThat(defaults.path("quietEnabled").asBoolean()).isFalse();
        assertThat(defaults.path("quietFrom").asString()).isEqualTo("22:00");
        assertThat(defaults.path("quietTo").asString()).isEqualTo("08:00");
        assertThat(defaults.path("quietDaysEnabled").asBoolean()).isFalse();
        assertThat(defaults.path("quietDays").toString()).isEqualTo("[6,7]");
        var fridays = t.member().put("/api/notifications/settings", Map.of("quietEnabled", false, "quietFrom", "22:00",
            "quietTo", "08:00", "quietDaysEnabled", true, "quietDays", List.of(6, 5), "timeZone", "Asia/Kuala_Lumpur"));
        assertThat(fridays.status()).as(fridays.body()).isEqualTo(200);
        assertThat(t.member().get("/api/notifications/settings").json().path("quietDays").toString()).isEqualTo("[5,6]");
        var badDay = t.member().put("/api/notifications/settings", Map.of("quietEnabled", true, "quietFrom", "22:00",
            "quietTo", "08:00", "quietDaysEnabled", true, "quietDays", List.of(8), "timeZone", "UTC"));
        assertThat(badDay.status()).isEqualTo(400);
        var badZone = t.member().put("/api/notifications/settings", Map.of("quietEnabled", true, "quietFrom", "22:00",
            "quietTo", "08:00", "quietDaysEnabled", false, "quietDays", List.of(6, 7), "timeZone", "Mars/Olympus"));
        assertThat(badZone.status()).isEqualTo(400);
        var badTime = t.member().put("/api/notifications/settings", Map.of("quietEnabled", true, "quietFrom", "25:00",
            "quietTo", "08:00", "quietDaysEnabled", false, "quietDays", List.of(6, 7), "timeZone", "UTC"));
        assertThat(badTime.status()).isEqualTo(400);
    }

    @Test
    void soundsHaveDefaultsAndSurviveSavingQuietHours() throws Exception {
        var t = team();
        var defaults = t.member().get("/api/notifications/settings").json();
        assertThat(defaults.path("messageSound").asString()).isEqualTo("chime");
        assertThat(defaults.path("callSound").asString()).isEqualTo("classic");

        var quietBase = Map.<String, Object>of("quietEnabled", false, "quietFrom", "22:00", "quietTo", "08:00",
            "quietDaysEnabled", false, "quietDays", List.of(6, 7), "timeZone", "UTC");
        var withSounds = new java.util.HashMap<String, Object>(quietBase);
        withSounds.put("messageSound", "off");
        withSounds.put("callSound", "soft");
        var saved = t.member().put("/api/notifications/settings", withSounds);
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        assertThat(saved.json().path("messageSound").asString()).isEqualTo("off");

        // 旧页面只发免打扰：声音不变
        t.member().put("/api/notifications/settings", quietBase);
        var after = t.member().get("/api/notifications/settings").json();
        assertThat(after.path("messageSound").asString()).isEqualTo("off");
        assertThat(after.path("callSound").asString()).isEqualTo("soft");

        var bad = new java.util.HashMap<String, Object>(quietBase);
        bad.put("callSound", "chime");
        assertThat(t.member().put("/api/notifications/settings", bad).status()).isEqualTo(400);

        // 提醒里带这个人选的提示音
        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            send(t.admin(), dm(t), "在吗", List.of());
            assertThat(memberSocket.await("notification").path("data").path("sound").asString()).isEqualTo("off");
        }
    }

    @Test
    void onlyKnownPushServicesAreAccepted() throws Exception {
        var t = team();
        var key = t.member().get("/api/notifications/push-key").json().path("publicKey").asString();
        assertThat(Base64.getUrlDecoder().decode(key)).hasSize(65);

        for (var endpoint : List.of("http://fcm.googleapis.com/fcm/send/x", "https://169.254.169.254/latest",
            "https://localhost/push", "https://fcm.googleapis.com.evil.test/x", "https://fcm.googleapis.com:8443/x")) {
            var res = t.member().post("/api/notifications/subscriptions", Map.of("endpoint", endpoint,
                "keys", Map.of("p256dh", key, "auth", "AAAAAAAAAAAAAAAAAAAAAA")));
            assertThat(res.status()).as(endpoint).isEqualTo(400);
            assertThat(res.code()).isEqualTo("invalid_subscription");
        }
        var badKeys = t.member().post("/api/notifications/subscriptions", Map.of(
            "endpoint", "https://fcm.googleapis.com/fcm/send/x", "keys", Map.of("p256dh", "AAAA", "auth", "AAAA")));
        assertThat(badKeys.code()).isEqualTo("invalid_subscription");
    }

    @Test
    void expiredSubscriptionsAreRemovedAndUnsubscribeStopsPushes() throws Exception {
        var t = team();
        // 推送服务对带 gone 的地址返回 410（见 RecordingPushGateway）
        var gone = subscribe(t.member(), "fcm.googleapis.com/gone");
        var live = subscribe(t.member(), "fcm.googleapis.com");

        assertThat(t.member().post("/api/notifications/test", null).json().path("sent").asInt()).isEqualTo(1);
        assertThat(pushes.to(live).getFirst().payload().path("title").asString()).isEqualTo("通知已开启");
        assertThat(pushes.to(gone)).isEmpty();
        // 失效的订阅已经删掉：重新订阅同一个地址不会撞上，而且换成另一个用户
        subscribeAt(t.admin(), gone);
        assertThat(t.member().post("/api/notifications/test", null).json().path("sent").asInt()).isEqualTo(1);

        var removed = t.member().post("/api/notifications/subscriptions/remove", Map.of("endpoint", live));
        assertThat(removed.status()).isEqualTo(204);
        assertThat(t.member().post("/api/notifications/test", null).json().path("sent").asInt()).isEqualTo(0);
    }

    private static void subscribeAt(ApiClient client, String endpoint) throws Exception {
        var generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        var key = (ECPublicKey) generator.generateKeyPair().getPublic();
        var raw = new byte[65];
        raw[0] = 4;
        var x = key.getW().getAffineX().toByteArray();
        var y = key.getW().getAffineY().toByteArray();
        System.arraycopy(x, Math.max(0, x.length - 32), raw, 1 + 32 - Math.min(32, x.length), Math.min(32, x.length));
        System.arraycopy(y, Math.max(0, y.length - 32), raw, 33 + 32 - Math.min(32, y.length), Math.min(32, y.length));
        var encoder = Base64.getUrlEncoder().withoutPadding();
        var res = client.post("/api/notifications/subscriptions", Map.of("endpoint", endpoint,
            "keys", Map.of("p256dh", encoder.encodeToString(raw), "auth", encoder.encodeToString(new byte[16]))));
        assertThat(res.status()).as(res.body()).isEqualTo(204);
    }
}
