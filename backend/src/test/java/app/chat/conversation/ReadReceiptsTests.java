package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** 已读回执：开关、查别人读到哪、read.receipt 推送。 */
class ReadReceiptsTests extends IntegrationTest {

    @Autowired
    private JdbcClient jdbc;

    private static JsonNode send(ApiClient client, String conversation, String text) {
        var res = client.post("/api/conversations/" + conversation + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", text));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static void read(ApiClient client, String conversation, long seq) {
        assertThat(client.post("/api/conversations/" + conversation + "/read", Map.of("seq", seq)).status())
            .isEqualTo(204);
    }

    private static void share(ApiClient client, boolean on) {
        var res = client.patch("/api/me", Map.of("shareReadReceipts", on));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
    }

    /** 看得到读到哪的人（关了回执的不算） */
    private static List<String> readers(ApiClient client, String conversation) {
        return reads(client, conversation, false);
    }

    /** 关了回执、只算进人数的人 */
    private static List<String> hidden(ApiClient client, String conversation) {
        return reads(client, conversation, true);
    }

    private static List<String> reads(ApiClient client, String conversation, boolean hidden) {
        var res = client.get("/api/conversations/" + conversation + "/reads");
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var ids = new ArrayList<String>();
        res.json().path("reads").forEach(r -> {
            if (r.path("hidden").asBoolean() == hidden) {
                ids.add(r.path("userId").asString());
                if (hidden) {
                    assertThat(r.path("lastReadSeq").asLong()).isZero();
                }
            }
        });
        return ids;
    }

    private String dm(ApiClient a, ApiClient b) {
        return a.post("/api/chats", Map.of("userIds", List.of(idOf(b)))).json().path("id").asString();
    }

    @Test
    void meReturnsAndPatchChangesTheSwitch() {
        var a = employee("Alice");
        assertThat(a.get("/api/me").json().path("shareReadReceipts").asBoolean()).isTrue();
        var off = a.patch("/api/me", Map.of("shareReadReceipts", false));
        assertThat(off.json().path("shareReadReceipts").asBoolean()).isFalse();
        // 不传不改，别的设置一起改也行
        var theme = a.patch("/api/me", Map.of("theme", "dark"));
        assertThat(theme.json().path("shareReadReceipts").asBoolean()).isFalse();
        assertThat(a.get("/api/me").json().path("shareReadReceipts").asBoolean()).isFalse();
        var on = a.patch("/api/me", Map.of("shareReadReceipts", true, "theme", "light"));
        assertThat(on.json().path("shareReadReceipts").asBoolean()).isTrue();
        assertThat(on.json().path("theme").asString()).isEqualTo("light");
    }

    @Test
    void dmReadsListsTheOtherPersonAndPushesToThem() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m = send(a, dm, "你好");
        long seq = m.path("seq").asLong();
        // 发的人自己的位置不推、b 还没读
        assertThat(readers(a, dm)).containsExactly(idOf(b));
        assertThat(a.get("/api/conversations/" + dm + "/reads").json().path("reads").get(0).path("lastReadSeq").asLong())
            .isZero();
        try (var socket = StompTestClient.connect(port, a)) {
            read(b, dm, seq);
            var event = socket.await("read.receipt");
            assertThat(event).isNotNull();
            assertThat(event.path("conversationId").asString()).isEqualTo(dm);
            assertThat(event.path("data").path("userId").asString()).isEqualTo(idOf(b));
            assertThat(event.path("data").path("lastReadSeq").asLong()).isEqualTo(seq);
        }
        var reads = a.get("/api/conversations/" + dm + "/reads").json().path("reads");
        assertThat(reads).hasSize(1);
        assertThat(reads.get(0).path("userId").asString()).isEqualTo(idOf(b));
        assertThat(reads.get(0).path("lastReadSeq").asLong()).isEqualTo(seq);
        // b 看 a：a 发消息时自己读到了，也开着回执
        assertThat(readers(b, dm)).containsExactly(idOf(a));
    }

    @Test
    void readerWhoTurnedItOffIsInvisibleAndBlind() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m = send(a, dm, "你好");
        share(b, false);
        assertThat(readers(a, dm)).isEmpty();
        assertThat(readers(b, dm)).isEmpty();
        try (var socket = StompTestClient.connect(port, a)) {
            read(b, dm, m.path("seq").asLong());
            assertThat(socket.withinOneSecond("read.receipt")).isNull();
        }
        share(b, true);
        assertThat(readers(a, dm)).containsExactly(idOf(b));
    }

    @Test
    void receiverWhoTurnedItOffGetsNoEvent() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m = send(a, dm, "你好");
        share(a, false);
        try (var socket = StompTestClient.connect(port, a)) {
            read(b, dm, m.path("seq").asLong());
            assertThat(socket.withinOneSecond("read.receipt")).isNull();
        }
    }

    @Test
    void channelAndTopicHaveReceiptsLikeGroups() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var c = employee("Carol");
        var team = createTeam("Studio", a, b, c);
        String channel = null;
        for (var conv : a.get("/api/teams/" + team + "/conversations").json()) {
            if (conv.path("isDefault").asBoolean()) {
                channel = conv.path("id").asString();
            }
        }
        var m = send(a, channel, "大家好");
        try (var socket = StompTestClient.connect(port, a)) {
            read(b, channel, m.path("seq").asLong());
            var event = socket.await("read.receipt");
            assertThat(event).isNotNull();
            assertThat(event.path("conversationId").asString()).isEqualTo(channel);
            assertThat(event.path("data").path("userId").asString()).isEqualTo(idOf(b));
        }
        assertThat(readers(a, channel)).contains(idOf(b), idOf(c)).doesNotContain(idOf(a));
        assertThat(readers(b, channel)).contains(idOf(a), idOf(c)).doesNotContain(idOf(b));

        // 话题也是：频道里的人都在话题里，读了就推
        var res = a.post("/api/conversations/" + channel + "/topics", Map.of("name", "需求"));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var topic = res.json().path("id").asString();
        var t = send(a, topic, "这个需求");
        try (var socket = StompTestClient.connect(port, a)) {
            read(c, topic, t.path("seq").asLong());
            var event = socket.await("read.receipt");
            assertThat(event).isNotNull();
            assertThat(event.path("conversationId").asString()).isEqualTo(topic);
            assertThat(event.path("data").path("userId").asString()).isEqualTo(idOf(c));
        }
        assertThat(readers(a, topic)).contains(idOf(b), idOf(c));

        // 关了回执的人在频道里一样看不到、也不被看到读到哪，但还算在人数里（「已读 n/m」的 m）
        share(c, false);
        assertThat(readers(a, channel)).contains(idOf(b)).doesNotContain(idOf(c));
        assertThat(hidden(a, channel)).containsExactly(idOf(c));
        assertThat(readers(c, channel)).isEmpty();
        assertThat(hidden(c, channel)).isEmpty();
    }

    @Test
    void groupPushesToTheOtherTwoOnly() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var c = employee("Carol");
        var group = a.post("/api/chats", Map.of("userIds", List.of(idOf(b), idOf(c)))).json().path("id").asString();
        assertThat(a.get("/api/conversations/" + group).json().path("type").asString()).isEqualTo("group");
        var m = send(a, group, "开会");
        long seq = m.path("seq").asLong();
        try (var sa = StompTestClient.connect(port, a); var sb = StompTestClient.connect(port, b);
             var sc = StompTestClient.connect(port, c)) {
            read(b, group, seq);
            for (var socket : List.of(sa, sc)) {
                var event = socket.await("read.receipt");
                assertThat(event).isNotNull();
                assertThat(event.path("data").path("userId").asString()).isEqualTo(idOf(b));
            }
            assertThat(sb.withinOneSecond("read.receipt")).isNull();
        }
        assertThat(readers(a, group)).containsExactlyInAnyOrder(idOf(b), idOf(c));
        assertThat(readers(c, group)).containsExactlyInAnyOrder(idOf(a), idOf(b));
        // 关了回执的 c 不在 a 的列表里
        share(c, false);
        assertThat(readers(a, group)).containsExactly(idOf(b));
    }

    @Test
    void markUnreadAndSendingDoNotPush() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m1 = send(a, dm, "一");
        var m2 = send(a, dm, "二");
        read(b, dm, m2.path("seq").asLong());
        try (var socket = StompTestClient.connect(port, a)) {
            assertThat(b.post("/api/conversations/" + dm + "/unread", Map.of("messageId", m2.path("id").asString()))
                .status()).isEqualTo(204);
            // 发消息（发的人自己读到自己那条）也不推
            send(b, dm, "回复");
            // 往前没动（读到的位置没变大）也不推
            read(b, dm, m1.path("seq").asLong());
            assertThat(socket.withinOneSecond("read.receipt")).isNull();
        }
    }

    private static long lastRead(ApiClient viewer, String conversation, String userId) {
        for (var r : viewer.get("/api/conversations/" + conversation + "/reads").json().path("reads")) {
            if (userId.equals(r.path("userId").asString())) {
                return r.path("lastReadSeq").asLong();
            }
        }
        throw new AssertionError("no read entry for " + userId);
    }

    @Test
    void sendingOrForwardingWithoutHavingReadDoesNotMoveTheSender() {
        var a = employee("Alice");
        var b = employee("Bob");
        var c = employee("Carol");
        var dm = dm(a, b);
        var other = dm(b, c);
        send(a, dm, "你还没看的消息");
        // b 没打开私聊就直接发一条：a 看 b 还是读到 0
        send(b, dm, "我先说");
        assertThat(lastRead(a, dm, idOf(b))).isZero();
        // b 把别的会话里的消息转发进来：同样不算读过
        var source = send(b, other, "要转发的");
        var res = b.post("/api/messages/" + source.path("id").asString() + "/forward",
            Map.of("conversationIds", List.of(dm)));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(lastRead(a, dm, idOf(b))).isZero();
        // b 自己发的不算未读：只有 a 的那一条是未读
        assertThat(b.get("/api/conversations/" + dm).json().path("unreadCount").asLong()).isEqualTo(1);
    }

    @Test
    void sendingWhenCaughtUpMovesTheSenderForward() {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m1 = send(a, dm, "一");
        read(b, dm, m1.path("seq").asLong());
        var mine = send(b, dm, "二");
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(mine.path("seq").asLong());
        assertThat(b.get("/api/conversations/" + dm).json().path("unreadCount").asLong()).isZero();
        // 连着发也一直跟着走
        var again = send(b, dm, "三");
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(again.path("seq").asLong());
    }

    @Test
    void removedAndDeactivatedMembersAreLeftOutOfReadsAndPushes() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var c = employee("Carol");
        var d = employee("Dave");
        var group = a.post("/api/chats", Map.of("userIds", List.of(idOf(b), idOf(c), idOf(d)))).json().path("id")
            .asString();
        var m = send(a, group, "开会");
        assertThat(readers(a, group)).containsExactlyInAnyOrder(idOf(b), idOf(c), idOf(d));
        // c 退群，d 的账号被停用
        assertThat(c.post("/api/conversations/" + group + "/leave", Map.of()).status()).isEqualTo(204);
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", UUID.fromString(idOf(d))).update();
        assertThat(readers(a, group)).containsExactly(idOf(b));
        try (var sa = StompTestClient.connect(port, a); var sc = StompTestClient.connect(port, c)) {
            read(b, group, m.path("seq").asLong());
            assertThat(sa.await("read.receipt")).isNotNull();
            assertThat(sc.withinOneSecond("read.receipt")).isNull();
        }
    }

    @Test
    void nonMemberGets404() {
        var a = employee("Alice");
        var b = employee("Bob");
        var c = employee("Carol");
        var dm = dm(a, b);
        assertThat(c.get("/api/conversations/" + dm + "/reads").status()).isEqualTo(404);
    }
}
