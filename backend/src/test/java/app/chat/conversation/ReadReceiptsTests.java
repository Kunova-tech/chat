package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** 已读回执：查别人读到哪、read.receipt 推送（人人都有，没有开关）。 */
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

    /** 列出来的人（其他在职成员） */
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
    void theOldSwitchIsGoneAndIgnored() {
        var a = employee("Alice");
        assertThat(a.get("/api/me").json().has("shareReadReceipts")).isFalse();
        // 旧客户端还会发这个字段：不报错，也不起作用
        var res = a.patch("/api/me", Map.of("shareReadReceipts", false));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var b = employee("Bob");
        var dm = dm(a, b);
        assertThat(readers(b, dm)).containsExactly(idOf(a));
        assertThat(readers(a, dm)).containsExactly(idOf(b));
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
        // b 看 a：a 发消息时自己读到了
        assertThat(readers(b, dm)).containsExactly(idOf(a));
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

    /** 标为未读只动自己的未读数：对方那边已经显示的「已读」不收回 */
    @Test
    void markUnreadDoesNotTakeTheReceiptBack() {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m1 = send(a, dm, "一");
        var m2 = send(a, dm, "二");
        read(b, dm, m2.path("seq").asLong());
        for (var m : List.of(m2, m1)) {
            assertThat(b.post("/api/conversations/" + dm + "/unread", Map.of("messageId", m.path("id").asString()))
                .status()).isEqualTo(204);
        }
        var mine = b.get("/api/conversations/" + dm).json();
        assertThat(mine.path("lastReadSeq").asLong()).isEqualTo(m1.path("seq").asLong() - 1);
        assertThat(mine.path("unreadCount").asLong()).isEqualTo(2);
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(m2.path("seq").asLong());

        // 之后来的新消息没读就是没读；再读一次照常往前走
        var m3 = send(a, dm, "三");
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(m2.path("seq").asLong());
        read(b, dm, m3.path("seq").asLong());
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(m3.path("seq").asLong());
        assertThat(b.get("/api/conversations/" + dm).json().path("unreadCount").asLong()).isZero();
    }

    /** 断网时读的，后来才补报：这期间在别的设备上标了未读，补报的不能把它又变成已读；真有更新的消息读了照常算 */
    @Test
    void aLateReportDoesNotUndoMarkUnread() {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m1 = send(a, dm, "一");
        var m2 = send(a, dm, "二");
        // 没标过未读：补报的照常算
        readLate(b, dm, m1.path("seq").asLong());
        assertThat(unread(b, dm)).isEqualTo(1);
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(m1.path("seq").asLong());

        read(b, dm, m2.path("seq").asLong());
        assertThat(b.post("/api/conversations/" + dm + "/unread", Map.of("messageId", m2.path("id").asString()))
            .status()).isEqualTo(204);
        readLate(b, dm, m2.path("seq").asLong());
        assertThat(unread(b, dm)).isEqualTo(1);

        var m3 = send(a, dm, "三");
        readLate(b, dm, m3.path("seq").asLong());
        assertThat(unread(b, dm)).isZero();
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(m3.path("seq").asLong());

        // 现在正看着的（不是补报）：标过未读也照常变成已读
        assertThat(b.post("/api/conversations/" + dm + "/unread", Map.of("messageId", m3.path("id").asString()))
            .status()).isEqualTo(204);
        read(b, dm, m3.path("seq").asLong());
        assertThat(unread(b, dm)).isZero();
    }

    /** 几点读的：每条消息记的是第一次读到它的时间，标为未读再读一遍不变 */
    @Test
    void messageReadsTellWhenEachMessageWasFirstRead() {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m1 = send(a, dm, "一");
        assertThat(messageReads(a, m1)).isEmpty();
        read(b, dm, m1.path("seq").asLong());
        var firstRead = readAt(a, m1);
        assertThat(Instant.parse(firstRead)).isAfterOrEqualTo(Instant.parse(m1.path("createdAt").asString()));

        var m2 = send(a, dm, "二");
        assertThat(messageReads(a, m2)).isEmpty();
        read(b, dm, m2.path("seq").asLong());
        var secondRead = readAt(a, m2);
        assertThat(Instant.parse(secondRead)).isAfter(Instant.parse(firstRead));
        assertThat(readAt(a, m1)).isEqualTo(firstRead);

        assertThat(b.post("/api/conversations/" + dm + "/unread", Map.of("messageId", m1.path("id").asString()))
            .status()).isEqualTo(204);
        assertThat(readAt(a, m2)).isEqualTo(secondRead);
        read(b, dm, m1.path("seq").asLong());
        read(b, dm, m2.path("seq").asLong());
        assertThat(readAt(a, m1)).isEqualTo(firstRead);
        assertThat(readAt(a, m2)).isEqualTo(secondRead);
    }

    /** 上线前读的只有位置、没有时间（V85 垫的那一行）：算读了，时间是空的，不会变成以后读新消息的时间 */
    @Test
    void messagesReadBeforeTimesWereKeptHaveNoTime() {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var old = send(a, dm, "旧的");
        read(b, dm, old.path("seq").asLong());
        jdbc.sql("UPDATE read_marks SET read_at = NULL WHERE conversation_id = :c").param("c", UUID.fromString(dm)).update();
        var fresh = send(a, dm, "新的");
        read(b, dm, fresh.path("seq").asLong());
        assertThat(messageReads(a, old)).hasSize(1);
        assertThat(messageReads(a, old).get(0).path("readAt").isNull()).isTrue();
        assertThat(messageReads(a, fresh).get(0).path("readAt").isNull()).isFalse();
    }

    @Test
    void messageReadsListOnlyThoseWhoReadItAndOnlyForMembers() {
        var a = employee("Alice");
        var b = employee("Bob");
        var c = employee("Carol");
        var outsider = employee("Dave");
        var group = a.post("/api/chats", Map.of("userIds", List.of(idOf(b), idOf(c)))).json().path("id").asString();
        var m = send(a, group, "开会");
        read(b, group, m.path("seq").asLong());
        assertThat(messageReads(a, m)).hasSize(1);
        assertThat(messageReads(a, m).get(0).path("userId").asString()).isEqualTo(idOf(b));
        assertThat(outsider.get("/api/messages/" + m.path("id").asString() + "/reads").status()).isEqualTo(404);
        // 退群的人不列，记录也跟着删（成员行没了）
        assertThat(b.post("/api/conversations/" + group + "/leave", Map.of()).status()).isEqualTo(204);
        assertThat(messageReads(a, m)).isEmpty();
    }

    private static JsonNode messageReads(ApiClient viewer, JsonNode message) {
        var res = viewer.get("/api/messages/" + message.path("id").asString() + "/reads");
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json().path("reads");
    }

    private static String readAt(ApiClient viewer, JsonNode message) {
        assertThat(messageReads(viewer, message)).hasSize(1);
        return messageReads(viewer, message).get(0).path("readAt").asString();
    }

    private static void readLate(ApiClient client, String conversation, long seq) {
        assertThat(client.post("/api/conversations/" + conversation + "/read", Map.of("seq", seq, "late", true)).status())
            .isEqualTo(204);
    }

    private static long unread(ApiClient client, String conversation) {
        return client.get("/api/conversations/" + conversation).json().path("unreadCount").asLong();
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

    private static void status(ApiClient client, String status) {
        assertThat(client.put("/api/me/presence", Map.of("status", status)).status()).isEqualTo(200);
    }

    private static boolean readHidden(ApiClient client, String conversation) {
        return client.get("/api/conversations/" + conversation).json().path("readHidden").asBoolean();
    }

    /** 显示为离线时读的：自己的未读清掉，对方看不到；换回来也不会自己变成已读，再打开那个会话才算 */
    @Test
    void readingWhileShownOfflineStaysHiddenUntilReadAgain() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m1 = send(a, dm, "一");
        read(b, dm, m1.path("seq").asLong());
        var m2 = send(a, dm, "二");
        status(b, "offline");
        try (var socket = StompTestClient.connect(port, a)) {
            read(b, dm, m2.path("seq").asLong());
            b.post("/api/conversations/" + dm + "/typing", Map.of("typing", true));
            assertThat(socket.withinOneSecond("read.receipt")).isNull();
            assertThat(socket.withinOneSecond("typing")).isNull();
        }
        assertThat(unread(b, dm)).isZero();
        assertThat(readHidden(b, dm)).isTrue();
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(m1.path("seq").asLong());
        assertThat(messageReads(a, m2)).isEmpty();
        assertThat(messageReads(a, m1)).hasSize(1);

        status(b, "auto");
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(m1.path("seq").asLong());
        try (var socket = StompTestClient.connect(port, a)) {
            read(b, dm, m2.path("seq").asLong());
            var event = socket.await("read.receipt");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("lastReadSeq").asLong()).isEqualTo(m2.path("seq").asLong());
        }
        assertThat(readHidden(b, dm)).isFalse();
        assertThat(readAt(a, m2)).isNotBlank();
    }

    /** 藏着读完又标为未读，换回来只读了前面一条：后面那条还是没读 */
    @Test
    void markingUnreadWhileHiddenDoesNotLeakHowFarWasRead() {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m1 = send(a, dm, "一");
        var m2 = send(a, dm, "二");
        status(b, "offline");
        read(b, dm, m2.path("seq").asLong());
        assertThat(b.post("/api/conversations/" + dm + "/unread", Map.of("messageId", m1.path("id").asString())).status())
            .isEqualTo(204);
        assertThat(lastRead(a, dm, idOf(b))).isZero();
        status(b, "auto");
        read(b, dm, m1.path("seq").asLong());
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(m1.path("seq").asLong());
        assertThat(messageReads(a, m2)).isEmpty();
    }

    /** 藏着读的当时没报上，换回来以后才补报：页面带着 hidden，照样不让对方知道 */
    @Test
    void aLateHiddenReportStaysHidden() {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m = send(a, dm, "一");
        assertThat(b.post("/api/conversations/" + dm + "/read",
            Map.of("seq", m.path("seq").asLong(), "late", true, "hidden", true)).status()).isEqualTo(204);
        assertThat(unread(b, dm)).isZero();
        assertThat(lastRead(a, dm, idOf(b))).isZero();
    }

    /** 互相的：自己显示为离线时也看不到别人读没读；换回来就又有了 */
    @Test
    void whileShownOfflineOthersReadsAreNotVisibleEither() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        var m = send(a, dm, "一");
        status(a, "offline");
        try (var socket = StompTestClient.connect(port, a)) {
            read(b, dm, m.path("seq").asLong());
            assertThat(socket.withinOneSecond("read.receipt")).isNull();
        }
        assertThat(readers(a, dm)).isEmpty();
        assertThat(messageReads(a, m)).isEmpty();
        status(a, "auto");
        assertThat(lastRead(a, dm, idOf(b))).isEqualTo(m.path("seq").asLong());
        assertThat(messageReads(a, m)).hasSize(1);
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
