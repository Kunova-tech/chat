package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 只对自己删除：删一条消息、清空私聊 / 小群的聊天记录（V39）。别人照常看得到。 */
class HiddenMessagesTests extends IntegrationTest {

    /** a 和 b 私聊；c 不在私聊里；channel 是团队默认频道 */
    record World(ApiClient a, ApiClient b, String bId, ApiClient c, String dm, String channel) {
    }

    private World world() {
        var a = employee("Alice");
        var b = employee("Bob");
        var c = employee("Carol");
        var team = createTeam("Studio", a, b, c);
        String channel = null;
        for (var conversation : a.get("/api/teams/" + team + "/conversations").json()) {
            if (conversation.path("isDefault").asBoolean()) {
                channel = conversation.path("id").asString();
            }
        }
        var dm = a.post("/api/chats", Map.of("userIds", List.of(idOf(b)))).json().path("id").asString();
        return new World(a, b, idOf(b), c, dm, channel);
    }

    private static JsonNode send(ApiClient client, String conversation, String text) {
        var res = client.post("/api/conversations/" + conversation + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", text));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static List<String> bodies(ApiClient client, String conversation, String query) {
        var result = new ArrayList<String>();
        client.get("/api/conversations/" + conversation + "/messages" + query).json().path("messages")
            .forEach(m -> result.add(m.path("body").asString()));
        return result;
    }

    private static ApiClient.Response hide(ApiClient client, String... ids) {
        return client.post("/api/messages/hide", Map.of("messageIds", List.of(ids)));
    }

    private static long searchCount(ApiClient client, String q) {
        var res = client.get("/api/search?q=" + URLEncoder.encode(q, StandardCharsets.UTF_8));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json().path("results").size();
    }

    @Test
    void hidingAMessageRemovesItOnlyForMe() throws Exception {
        var w = world();
        var m1 = send(w.a(), w.dm(), "第一条 hideneedle");
        send(w.b(), w.dm(), "第二条");
        long syncedTo = m1.path("seq").asLong();

        try (var socket = StompTestClient.connect(port, w.b())) {
            // 别人的消息也能只对自己删
            assertThat(hide(w.b(), m1.path("id").asString()).status()).isEqualTo(204);
            var event = socket.withinOneSecond("messages.hidden");
            assertThat(event).isNotNull();
            assertThat(event.path("conversationId").asString()).isEqualTo(w.dm());
            assertThat(event.path("data").path("messageIds").get(0).asString()).isEqualTo(m1.path("id").asString());
        }

        assertThat(bodies(w.b(), w.dm(), "")).containsExactly("第二条");
        assertThat(bodies(w.a(), w.dm(), "")).containsExactly("第一条 hideneedle", "第二条");
        // 搜索也搜不到（别人照常搜得到）
        assertThat(searchCount(w.b(), "hideneedle")).isZero();
        assertThat(searchCount(w.a(), "hideneedle")).isEqualTo(1);

        // 别的设备补拉：带回删掉的 id
        var page = w.b().get("/api/conversations/" + w.dm() + "/messages?after=" + syncedTo).json();
        assertThat(page.path("hiddenIds").valueStream().map(JsonNode::asString).toList())
            .contains(m1.path("id").asString());

        // 别人点表情改了这条（占新号），补拉也不会把它带回来
        w.a().post("/api/messages/" + m1.path("id").asString() + "/reactions", Map.of("emoji", "👍"));
        assertThat(bodies(w.b(), w.dm(), "?after=" + syncedTo)).doesNotContain("第一条 hideneedle");

        // 再删一次不出错
        assertThat(hide(w.b(), m1.path("id").asString()).status()).isEqualTo(204);
    }

    @Test
    void hiddenUnreadMessagesDoNotCountAsUnread() {
        var w = world();
        var m1 = send(w.a(), w.dm(), "一");
        send(w.a(), w.dm(), "二");
        assertThat(w.b().get("/api/conversations/" + w.dm()).json().path("unreadCount").asLong()).isEqualTo(2);
        hide(w.b(), m1.path("id").asString());
        assertThat(w.b().get("/api/conversations/" + w.dm()).json().path("unreadCount").asLong()).isEqualTo(1);
    }

    @Test
    void hidingNeedsMembershipAndOneConversation() {
        var w = world();
        var inDm = send(w.a(), w.dm(), "私聊");
        var inChannel = send(w.a(), w.channel(), "频道");
        // 不是成员：当它不存在
        assertThat(hide(w.c(), inDm.path("id").asString()).status()).isEqualTo(404);
        assertThat(hide(w.b(), UUID.randomUUID().toString()).status()).isEqualTo(404);
        assertThat(hide(w.a(), inDm.path("id").asString(), inChannel.path("id").asString()).status()).isEqualTo(400);
        // 频道里也能删单条
        assertThat(hide(w.b(), inChannel.path("id").asString()).status()).isEqualTo(204);
        assertThat(bodies(w.b(), w.channel(), "")).doesNotContain("频道");
    }

    @Test
    void clearingAChatHidesEverythingUpToThenAndKeepsNewMessages() throws Exception {
        var w = world();
        send(w.a(), w.dm(), "旧的 clearneedle");
        var last = send(w.a(), w.dm(), "旧的二");

        try (var socket = StompTestClient.connect(port, w.b())) {
            var res = w.b().post("/api/conversations/" + w.dm() + "/clear", Map.of("upToSeq", last.path("seq").asLong()));
            assertThat(res.status()).as(res.body()).isEqualTo(200);
            assertThat(res.json().path("clearedSeq").asLong()).isEqualTo(last.path("seq").asLong());
            var event = socket.withinOneSecond("conversation.cleared");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("clearedSeq").asLong()).isEqualTo(last.path("seq").asLong());
        }

        var convo = w.b().get("/api/conversations/" + w.dm()).json();
        assertThat(convo.path("clearedSeq").asLong()).isEqualTo(last.path("seq").asLong());
        assertThat(convo.path("unreadCount").asLong()).isZero();
        assertThat(bodies(w.b(), w.dm(), "")).isEmpty();
        assertThat(searchCount(w.b(), "clearneedle")).isZero();
        // 对方不受影响
        assertThat(bodies(w.a(), w.dm(), "")).containsExactly("旧的 clearneedle", "旧的二");

        // 只是清空：聊天还在列表里，新消息照常出现
        assertThat(chatIds(w.b())).contains(w.dm());
        send(w.a(), w.dm(), "新的");
        assertThat(bodies(w.b(), w.dm(), "")).containsExactly("新的");
        assertThat(w.b().get("/api/conversations/" + w.dm()).json().path("unreadCount").asLong()).isEqualTo(1);
        var page = w.b().get("/api/conversations/" + w.dm() + "/messages?after=0").json();
        assertThat(page.path("clearedSeq").asLong()).isEqualTo(last.path("seq").asLong());
    }

    @Test
    void clearingOnlyGoesUpToWhatTheClientHadSeen() {
        var w = world();
        var seen = send(w.a(), w.dm(), "看过的");
        send(w.a(), w.dm(), "刚到的");
        w.b().post("/api/conversations/" + w.dm() + "/clear", Map.of("upToSeq", seen.path("seq").asLong()));
        assertThat(bodies(w.b(), w.dm(), "")).containsExactly("刚到的");
    }

    @Test
    void channelsCannotBeCleared() {
        var w = world();
        send(w.a(), w.channel(), "频道消息");
        var res = w.b().post("/api/conversations/" + w.channel() + "/clear", Map.of("upToSeq", 100));
        assertThat(res.status()).isEqualTo(409);
        assertThat(res.json().path("code").asString()).isEqualTo("cannot_clear");
        assertThat(w.c().post("/api/conversations/" + w.dm() + "/clear", Map.of("upToSeq", 1)).status())
            .isEqualTo(404);
    }

    private static List<String> chatIds(ApiClient client) {
        var res = client.get("/api/chats");
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json().valueStream().map(c -> c.path("id").asString()).toList();
    }

    @Test
    void deletingAChatTakesItOffMyListUntilSomethingNewArrives() throws Exception {
        var w = world();
        var last = send(w.a(), w.dm(), "旧的");
        w.b().put("/api/conversations/" + w.dm() + "/pin", Map.of("pinned", true));

        try (var socket = StompTestClient.connect(port, w.b())) {
            var res = w.b().post("/api/conversations/" + w.dm() + "/remove", Map.of("upToSeq", last.path("seq").asLong()));
            assertThat(res.status()).as(res.body()).isEqualTo(204);
            // 带清到哪：已经收到更新的消息的设备不拿掉它
            var removed = socket.withinOneSecond("conversation.removed");
            assertThat(removed).isNotNull();
            assertThat(removed.path("data").path("clearedSeq").asLong()).isEqualTo(last.path("seq").asLong());
        }
        assertThat(chatIds(w.b())).doesNotContain(w.dm());
        assertThat(bodies(w.b(), w.dm(), "")).isEmpty();
        // 对方那边不受影响
        assertThat(chatIds(w.a())).contains(w.dm());

        // 对方再发消息：回到列表，以前的记录还是清空的，也不再置顶
        send(w.a(), w.dm(), "新的");
        assertThat(chatIds(w.b())).contains(w.dm());
        assertThat(bodies(w.b(), w.dm(), "")).containsExactly("新的");
        assertThat(w.b().get("/api/conversations/" + w.dm()).json().path("pinned").asBoolean()).isFalse();

        // 之后只是清空记录：聊天留在列表里
        var newest = send(w.a(), w.dm(), "再一条");
        w.b().post("/api/conversations/" + w.dm() + "/clear", Map.of("upToSeq", newest.path("seq").asLong()));
        assertThat(chatIds(w.b())).contains(w.dm());
    }

    @Test
    void openingTheChatAgainBringsItBack() {
        var w = world();
        var last = send(w.a(), w.dm(), "旧的");
        w.b().post("/api/conversations/" + w.dm() + "/remove", Map.of("upToSeq", last.path("seq").asLong()));
        assertThat(chatIds(w.b())).doesNotContain(w.dm());

        var opened = w.b().post("/api/chats", Map.of("userIds", List.of(idOf(w.a()))));
        assertThat(opened.json().path("id").asString()).isEqualTo(w.dm());
        assertThat(chatIds(w.b())).contains(w.dm());
    }

    @Test
    void channelsCannotBeDeleted() {
        var w = world();
        var res = w.b().post("/api/conversations/" + w.channel() + "/remove", Map.of("upToSeq", 0));
        assertThat(res.status()).isEqualTo(409);
        assertThat(res.json().path("code").asString()).isEqualTo("cannot_remove");
        assertThat(w.c().post("/api/conversations/" + w.dm() + "/remove", Map.of("upToSeq", 0)).status()).isEqualTo(404);
    }
}
