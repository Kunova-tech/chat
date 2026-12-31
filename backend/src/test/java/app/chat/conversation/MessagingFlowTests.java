package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.databind.JsonNode;

/** 频道、私聊、消息的 seq 和去重、实时推送、断线补齐，以及冲刺 2 的安全验收项。 */
@ExtendWith(OutputCaptureExtension.class)
class MessagingFlowTests extends IntegrationTest {

    record Team(String id, ApiClient admin, String adminId, ApiClient member, String memberId) {
    }

    private Team team() {
        var admin = signedUp(uniqueEmail("admin"), "Admin");
        var member = signedUp(uniqueEmail("member"), "Member");
        var teamId = createTeam("Studio", admin, member);
        return new Team(teamId, admin, me(admin), member, me(member));
    }

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    private static String defaultChannel(ApiClient client, String teamId) {
        for (var c : client.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    private static ApiClient.Response send(ApiClient client, String conversationId, UUID clientMsgId, String body) {
        return client.post("/api/conversations/" + conversationId + "/messages",
            Map.of("clientMsgId", clientMsgId.toString(), "body", body));
    }

    private static JsonNode send(ApiClient client, String conversationId, String body) {
        var res = send(client, conversationId, UUID.randomUUID(), body);
        assertThat(res.status()).isEqualTo(201);
        return res.json();
    }

    private static List<Long> seqs(JsonNode messages) {
        var result = new ArrayList<Long>();
        messages.forEach(m -> result.add(m.path("seq").asLong()));
        return result;
    }

    @Test
    void everyMemberIsInTheDefaultChannel() {
        var t = team();
        var adminList = t.admin().get("/api/teams/" + t.id() + "/conversations").json();
        assertThat(adminList.size()).isEqualTo(1);
        var general = adminList.get(0);
        assertThat(general.path("name").asString()).isEqualTo("综合");
        assertThat(general.path("type").asString()).isEqualTo("channel");
        // 负责人、成员，加上建团队的管理员
        assertThat(general.path("memberIds").size()).isEqualTo(3);
        assertThat(defaultChannel(t.member(), t.id())).isEqualTo(general.path("id").asString());

        var left = t.member().post("/api/conversations/" + general.path("id").asString() + "/leave", null);
        assertThat(left.status()).isEqualTo(409);
        assertThat(left.code()).isEqualTo("cannot_leave");
    }

    @Test
    void messagesArriveInOrderAndCountAsUnread() throws Exception {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());

        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            var sent = send(t.admin(), channel, "大家好");
            assertThat(sent.path("seq").asLong()).isEqualTo(1);
            assertThat(sent.path("senderId").asString()).isEqualTo(t.adminId());

            var event = memberSocket.await("message.created");
            assertThat(event).isNotNull();
            assertThat(event.path("conversationId").asString()).isEqualTo(channel);
            assertThat(event.path("seq").asLong()).isEqualTo(1);
            assertThat(event.path("data").path("body").asString()).isEqualTo("大家好");
            assertThat(event.path("data").path("createdAt").asString()).contains("T");
        }

        send(t.admin(), channel, "第二条");
        var memberView = t.member().get("/api/conversations/" + channel).json();
        assertThat(memberView.path("lastSeq").asLong()).isEqualTo(2);
        assertThat(memberView.path("unreadCount").asLong()).isEqualTo(2);
        // 自己发的不算未读
        assertThat(t.admin().get("/api/conversations/" + channel).json().path("unreadCount").asLong()).isZero();

        assertThat(t.member().post("/api/conversations/" + channel + "/read", Map.of("seq", 2)).status())
            .isEqualTo(204);
        // 只往前走
        t.member().post("/api/conversations/" + channel + "/read", Map.of("seq", 1));
        memberView = t.member().get("/api/conversations/" + channel).json();
        assertThat(memberView.path("lastReadSeq").asLong()).isEqualTo(2);
        assertThat(memberView.path("unreadCount").asLong()).isZero();
    }

    /**
     * 同一个人开着好几台设备（手机、电脑、第二个标签页），每台都要收到推送。
     * 以前开了 preserveReceiveOrder 时，Spring 只送到第一个连接，后面的连接全部报错丢掉。
     */
    @Test
    void everyDeviceOfARecipientGetsThePush() throws Exception {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());
        var memberEmail = t.member().get("/api/me").json().path("email").asString();
        try (var phone = StompTestClient.connect(port, t.member());
             var laptop = StompTestClient.connect(port, signedIn(memberEmail));
             var tab = StompTestClient.connect(port, signedIn(memberEmail))) {
            send(t.admin(), channel, "三台都要收到");
            for (var device : List.of(phone, laptop, tab)) {
                var event = device.await("message.created");
                assertThat(event).as("message.created on every device").isNotNull();
                assertThat(event.path("data").path("body").asString()).isEqualTo("三台都要收到");
            }
        }
    }

    @Test
    void readOnOneDeviceUpdatesTheOthers() throws Exception {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());
        send(t.admin(), channel, "hi");
        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            t.member().post("/api/conversations/" + channel + "/read", Map.of("seq", 1));
            var event = memberSocket.await("read.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("lastReadSeq").asLong()).isEqualTo(1);
        }
    }

    @Test
    void historyPagesAndCatchUpAfterADisconnect() {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());
        for (int i = 1; i <= 7; i++) {
            send(t.admin(), channel, "m" + i);
        }
        var base = "/api/conversations/" + channel + "/messages";

        var latest = t.member().get(base + "?limit=3").json();
        assertThat(seqs(latest.path("messages"))).containsExactly(5L, 6L, 7L);
        assertThat(latest.path("hasMore").asBoolean()).isTrue();

        var older = t.member().get(base + "?before=5&limit=3").json();
        assertThat(seqs(older.path("messages"))).containsExactly(2L, 3L, 4L);
        assertThat(older.path("hasMore").asBoolean()).isTrue();
        var oldest = t.member().get(base + "?before=2&limit=3").json();
        assertThat(seqs(oldest.path("messages"))).containsExactly(1L);
        assertThat(oldest.path("hasMore").asBoolean()).isFalse();

        // 断线时最后看到第 3 条，重连后补拉
        var missed = t.member().get(base + "?after=3&limit=2").json();
        assertThat(seqs(missed.path("messages"))).containsExactly(4L, 5L);
        assertThat(missed.path("hasMore").asBoolean()).isTrue();
        var rest = t.member().get(base + "?after=5&limit=2").json();
        assertThat(seqs(rest.path("messages"))).containsExactly(6L, 7L);
        assertThat(rest.path("hasMore").asBoolean()).isFalse();
    }

    @Test
    void resendingTheSameMessageDoesNotDuplicateIt() {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());
        var clientMsgId = UUID.randomUUID();

        var first = send(t.admin(), channel, clientMsgId, "只发一次");
        var again = send(t.admin(), channel, clientMsgId, "只发一次");

        assertThat(first.status()).isEqualTo(201);
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.json().path("id").asString()).isEqualTo(first.json().path("id").asString());
        assertThat(again.json().path("seq").asLong()).isEqualTo(1);
        assertThat(t.member().get("/api/conversations/" + channel + "/messages").json()
            .path("messages").size()).isEqualTo(1);
    }

    @Test
    void parallelSendsGetGaplessSequenceNumbers() throws Exception {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());
        var dupId = UUID.randomUUID();

        try (var pool = Executors.newFixedThreadPool(8)) {
            var futures = IntStream.range(0, 24).mapToObj(i -> pool.submit(() -> {
                var sender = i % 2 == 0 ? t.admin() : t.member();
                // 其中 4 个请求用同一个 clientMsgId，模拟网络重试
                var id = i % 6 == 0 ? dupId : UUID.randomUUID();
                var who = i % 6 == 0 ? t.admin() : sender;
                return send(who, channel, id, "msg " + i).status();
            })).toList();
            for (var f : futures) {
                assertThat(f.get()).isIn(200, 201);
            }
        }

        var messages = t.member().get("/api/conversations/" + channel + "/messages?limit=200").json().path("messages");
        assertThat(messages.size()).isEqualTo(21); // 24 个请求，其中 4 个重复只算 1 条
        assertThat(seqs(messages)).containsExactlyElementsOf(
            IntStream.rangeClosed(1, 21).mapToObj(Long::valueOf).toList());
    }

    @Test
    void directMessagesAreReusedAndPrivateEvenFromAdmins() throws Exception {
        var t = team();
        var third = signedUp(uniqueEmail("third"), "Third");
        assertThat(companyAdmin().post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(me(third)), "role", "member")).status()).isEqualTo(200);
        var thirdId = me(third);

        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            var dm = third.post("/api/chats", Map.of("userIds", List.of(t.memberId())));
            assertThat(dm.status()).isEqualTo(201);
            assertThat(dm.json().path("type").asString()).isEqualTo("dm");
            var dmId = dm.json().path("id").asString();

            var added = memberSocket.await("conversation.added");
            assertThat(added).isNotNull();
            assertThat(added.path("conversationId").asString()).isEqualTo(dmId);

            // 对方再打开同一个私聊，拿到的是同一个
            var reopened = t.member().post("/api/chats", Map.of("userIds", List.of(thirdId)));
            assertThat(reopened.json().path("id").asString()).isEqualTo(dmId);

            send(third, dmId, "只有我们俩能看到");

            // 团队管理员也看不到别人的私聊：不是成员就当它不存在（404）
            assertThat(t.admin().get("/api/conversations/" + dmId).code()).isEqualTo("conversation_not_found");
            assertThat(t.admin().get("/api/conversations/" + dmId + "/messages").status()).isEqualTo(404);
            assertThat(send(t.admin(), dmId, UUID.randomUUID(), "偷看").status()).isEqualTo(404);
            assertThat(t.admin().post("/api/conversations/" + dmId + "/join", null).status()).isEqualTo(404);
            assertThat(t.admin().get("/api/teams/" + t.id() + "/conversations").json().size()).isEqualTo(1);

            assertThat(t.member().post("/api/conversations/" + dmId + "/leave", null).code())
                .isEqualTo("cannot_leave");
        }

        var group = t.admin().post("/api/chats",
            Map.of("userIds", List.of(t.memberId(), thirdId)));
        assertThat(group.json().path("type").asString()).isEqualTo("group");
        assertThat(group.json().path("memberIds").size()).isEqualTo(3);

        // 聊天不看团队：不在这个团队里的同事也能开私聊
        var outsider = signedUp(uniqueEmail("outsider"), "Outsider");
        assertThat(t.admin().post("/api/chats", Map.of("userIds", List.of(me(outsider)))).status()).isEqualTo(201);
    }

    @Test
    void channelsCanBeCreatedAndPrivateOnesLeft() throws Exception {
        var t = team();
        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            var created = t.admin().post("/api/teams/" + t.id() + "/channels", Map.of("name", "设计", "topic", "评审"));
            assertThat(created.status()).isEqualTo(201);
            // 标准频道：团队全员直接在里面，成员收到 conversation.added
            assertThat(memberSocket.await("conversation.added").path("conversationId").asString())
                .isEqualTo(created.json().path("id").asString());
        }
        assertThat(t.admin().post("/api/teams/" + t.id() + "/channels", Map.of("name", "设计")).code())
            .isEqualTo("channel_name_taken");

        var secret = t.admin().post("/api/teams/" + t.id() + "/channels", Map.of("name", "机密", "isPrivate", true));
        var secretId = secret.json().path("id").asString();
        assertThat(t.member().get("/api/teams/" + t.id() + "/channels").json().size()).isZero();
        assertThat(t.member().post("/api/conversations/" + secretId + "/join", null).status()).isEqualTo(404);
        assertThat(t.admin().post("/api/conversations/" + secretId + "/members",
            Map.of("userIds", List.of(t.memberId()))).status()).isEqualTo(200);
        assertThat(t.member().get("/api/conversations/" + secretId).status()).isEqualTo(200);
        assertThat(t.member().post("/api/conversations/" + secretId + "/leave", null).status()).isEqualTo(204);
    }

    @Test
    void removedMembersLoseTheirConversations() throws Exception {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());
        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            assertThat(companyAdmin().delete("/api/teams/" + t.id() + "/members/" + t.memberId()).status()).isEqualTo(204);
            var removed = memberSocket.await("conversation.removed");
            assertThat(removed).isNotNull();
            assertThat(removed.path("conversationId").asString()).isEqualTo(channel);
        }
        // 被移出团队的人连团队都不在了，频道当它不存在
        assertThat(t.member().get("/api/conversations/" + channel + "/messages").status()).isEqualTo(404);
    }

    @Test
    void messagesTakeUpTo20000Characters() throws Exception {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());
        var longest = "长".repeat(20_000);
        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            var sent = send(t.admin(), channel, UUID.randomUUID(), longest);
            assertThat(sent.status()).isEqualTo(201);
            assertThat(memberSocket.await("message.created").toString()).contains(longest); // 整条推得过去
            var id = sent.json().path("id").asString();
            assertThat(t.admin().patch("/api/messages/" + id, Map.of("body", "改".repeat(20_000))).status()).isEqualTo(200);
            assertThat(t.admin().patch("/api/messages/" + id, Map.of("body", "改".repeat(20_001))).status()).isEqualTo(400);
        }
        assertThat(send(t.admin(), channel, UUID.randomUUID(), longest + "长").status()).isEqualTo(400);
    }

    @Test
    void htmlIsStoredAsPlainText() {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());
        var body = "<script>alert(1)</script><img src=x onerror=alert(2)>";
        send(t.admin(), channel, body);
        var stored = t.member().get("/api/conversations/" + channel + "/messages").json().path("messages").get(0);
        assertThat(stored.path("body").asString()).isEqualTo(body);
    }

    @Test
    void logsNeverContainMessageBodies(CapturedOutput output) throws Exception {
        var t = team();
        var channel = defaultChannel(t.admin(), t.id());
        var secret = "secret-" + UUID.randomUUID();
        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            send(t.admin(), channel, secret);
            assertThat(memberSocket.await("message.created")).isNotNull();
        }
        send(t.admin(), channel, UUID.randomUUID(), "x".repeat(20_001)); // 超长被拒绝，也不能把内容写进日志
        assertThat(output.getAll()).doesNotContain(secret).doesNotContain("xxxxxxxxxx");
    }

    @Test
    void websocketRejectsOtherOriginsAndAnonymousUsers() throws Exception {
        var t = team();
        assertThatThrownBy(() -> StompTestClient.connect(port, t.member(), "http://evil.example"))
            .isInstanceOf(Exception.class);
        assertThatThrownBy(() -> StompTestClient.connect(port, client()))
            .isInstanceOf(Exception.class);
        try (var ok = StompTestClient.connect(port, t.member())) {
            assertThat(ok.isConnected()).isTrue();
        }
    }

    @Test
    void presenceFollowsConnections() throws Exception {
        var t = team();
        try (var adminSocket = StompTestClient.connect(port, t.admin())) {
            var memberSocket = StompTestClient.connect(port, t.member());
            var online = adminSocket.await(e -> "presence.changed".equals(e.path("type").asString())
                && e.path("data").path("userId").asString().equals(t.memberId()));
            assertThat(online).isNotNull();
            assertThat(online.path("data").path("online").asBoolean()).isTrue();
            assertThat(t.admin().get("/api/presence").json().toString()).contains(t.memberId());

            memberSocket.close();
            var offline = adminSocket.await(e -> "presence.changed".equals(e.path("type").asString())
                && !e.path("data").path("online").asBoolean());
            assertThat(offline).isNotNull();
            assertThat(t.admin().get("/api/presence").json().toString())
                .doesNotContain(t.memberId());
        }
    }

    @Test
    void presenceIsCompanyWide() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = me(ann);
        try (var benSocket = StompTestClient.connect(port, ben)) {
            var annSocket = StompTestClient.connect(port, ann);
            var online = benSocket.await(e -> "presence.changed".equals(e.path("type").asString())
                && e.path("data").path("userId").asString().equals(annId));
            assertThat(online).isNotNull();
            assertThat(online.path("data").path("online").asBoolean()).isTrue();
            assertThat(ben.get("/api/presence").json().toString()).contains(annId);
            annSocket.close();
        }
        assertThat(client().get("/api/presence").status()).isEqualTo(401);
    }
}
