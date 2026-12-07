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
import tools.jackson.databind.JsonNode;

/** 已读回执：开关、查别人读到哪、read.receipt 推送。 */
class ReadReceiptsTests extends IntegrationTest {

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

    private static List<String> readers(ApiClient client, String conversation) {
        var res = client.get("/api/conversations/" + conversation + "/reads");
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var ids = new ArrayList<String>();
        res.json().path("reads").forEach(r -> ids.add(r.path("userId").asString()));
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
    void channelHasNoReceipts() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var team = createTeam("Studio", a, b);
        String channel = null;
        for (var c : a.get("/api/teams/" + team + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                channel = c.path("id").asString();
            }
        }
        var m = send(a, channel, "大家好");
        try (var socket = StompTestClient.connect(port, a)) {
            read(b, channel, m.path("seq").asLong());
            assertThat(socket.withinOneSecond("read.receipt")).isNull();
        }
        assertThat(readers(a, channel)).isEmpty();
        assertThat(readers(b, channel)).isEmpty();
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

    @Test
    void nonMemberGets404() {
        var a = employee("Alice");
        var b = employee("Bob");
        var c = employee("Carol");
        var dm = dm(a, b);
        assertThat(c.get("/api/conversations/" + dm + "/reads").status()).isEqualTo(404);
    }
}
