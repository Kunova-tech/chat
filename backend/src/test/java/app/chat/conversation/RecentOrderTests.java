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

/** 「最近」手动排序：整份顺序发上来，编成 1..n，别的清空；只对自己，只认自己在的聊天。 */
class RecentOrderTests extends IntegrationTest {

    private static String chatWith(ApiClient me, ApiClient other) {
        var res = me.post("/api/chats", Map.of("userIds", List.of(idOf(other))));
        assertThat(res.status()).isIn(200, 201);
        return res.json().path("id").asString();
    }

    private static JsonNode chat(ApiClient me, String id) {
        for (var c : me.get("/api/chats").json()) {
            if (c.path("id").asString().equals(id)) {
                return c;
            }
        }
        throw new AssertionError("no chat " + id);
    }

    private static Double position(ApiClient me, String id) {
        var p = chat(me, id).path("recentPosition");
        return p.isNull() || p.isMissingNode() ? null : p.asDouble();
    }

    @Test
    void theOrderIsSavedAsOneToNAndOthersAreCleared() throws Exception {
        var me = employee("排序的人");
        var a = chatWith(me, employee("甲"));
        var b = chatWith(me, employee("乙"));
        var c = chatWith(me, employee("丙"));
        assertThat(position(me, a)).isNull();

        try (var socket = StompTestClient.connect(port, me)) {
            assertThat(me.put("/api/chats/recent-order", Map.of("ids", List.of(b, a, c))).status()).isEqualTo(204);
            var event = socket.withinOneSecond("chats.order");
            assertThat(event).isNotNull();
            var ids = new ArrayList<String>();
            event.path("data").path("ids").forEach(n -> ids.add(n.asString()));
            assertThat(ids).containsExactly(b, a, c);
        }
        assertThat(position(me, b)).isEqualTo(1.0);
        assertThat(position(me, a)).isEqualTo(2.0);
        assertThat(position(me, c)).isEqualTo(3.0);

        // 下一次只发了两个：没发的那个清空（排到最上面）
        assertThat(me.put("/api/chats/recent-order", Map.of("ids", List.of(c, b))).status()).isEqualTo(204);
        assertThat(position(me, c)).isEqualTo(1.0);
        assertThat(position(me, b)).isEqualTo(2.0);
        assertThat(position(me, a)).isNull();
    }

    @Test
    void onlyMyOwnOrderChanges() {
        var me = employee("我");
        var other = employee("对方");
        var chat = chatWith(me, other);
        me.put("/api/chats/recent-order", Map.of("ids", List.of(chat)));
        assertThat(position(me, chat)).isEqualTo(1.0);
        assertThat(position(other, chat)).isNull();
    }

    @Test
    void aPinnedChatInTheListIsUnpinned() {
        var me = employee("置顶的人");
        var a = chatWith(me, employee("甲"));
        var b = chatWith(me, employee("乙"));
        assertThat(me.put("/api/conversations/" + a + "/pin", Map.of("pinned", true)).status()).isEqualTo(200);

        me.put("/api/chats/recent-order", Map.of("ids", List.of(b, a)));
        assertThat(chat(me, a).path("pinned").asBoolean()).isFalse();
        assertThat(chat(me, a).path("pinPosition").isNull()).isTrue();
        assertThat(position(me, a)).isEqualTo(2.0);
    }

    @Test
    void clearingGoesBackToTimeOrder() throws Exception {
        var me = employee("清掉的人");
        var a = chatWith(me, employee("甲"));
        me.put("/api/chats/recent-order", Map.of("ids", List.of(a)));

        try (var socket = StompTestClient.connect(port, me)) {
            assertThat(me.delete("/api/chats/recent-order").status()).isEqualTo(204);
            var event = socket.withinOneSecond("chats.order");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("ids").size()).isZero();
        }
        assertThat(position(me, a)).isNull();
        // 再清一次什么都不变，也不报错
        assertThat(me.delete("/api/chats/recent-order").status()).isEqualTo(204);
    }

    @Test
    void aNewMessageClearsTheChatsPositionForEveryoneSoItJumpsToTheTop() {
        var me = employee("排过的人");
        var other = employee("发消息的人");
        var a = chatWith(me, other);
        var b = chatWith(me, employee("乙"));
        me.put("/api/chats/recent-order", Map.of("ids", List.of(b, a)));
        other.put("/api/chats/recent-order", Map.of("ids", List.of(a)));

        var sent = other.post("/api/conversations/" + a + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "在吗"));
        assertThat(sent.status()).isIn(200, 201);
        assertThat(position(me, a)).isNull();
        assertThat(position(other, a)).isNull();
        // 没来消息的照样留在拖过的位置
        assertThat(position(me, b)).isEqualTo(1.0);
    }

    @Test
    void someoneElsesChatIsNotFoundAndChannelsAndRepeatsAreRejected() {
        var me = employee("我");
        var mine = chatWith(me, employee("甲"));
        var stranger = employee("陌生人");
        var notMine = chatWith(stranger, employee("乙"));
        var res = me.put("/api/chats/recent-order", Map.of("ids", List.of(mine, notMine)));
        assertThat(res.status()).isEqualTo(404);
        assertThat(me.put("/api/chats/recent-order", Map.of("ids", List.of(UUID.randomUUID().toString()))).status())
            .isEqualTo(404);

        var leader = employee("负责人");
        var teamId = createTeam("小组", leader, me);
        var channel = me.get("/api/teams/" + teamId + "/conversations").json().get(0).path("id").asString();
        var channelRes = me.put("/api/chats/recent-order", Map.of("ids", List.of(mine, channel)));
        assertThat(channelRes.status()).isEqualTo(400);
        assertThat(channelRes.code()).isEqualTo("invalid_recent_order");

        var repeat = me.put("/api/chats/recent-order", Map.of("ids", List.of(mine, mine)));
        assertThat(repeat.status()).isEqualTo(400);
        assertThat(position(me, mine)).isNull();
    }

    @Test
    void tooManyIdsAreRejected() {
        var me = employee("很多的人");
        var ids = new ArrayList<String>();
        for (int i = 0; i < 1001; i++) {
            ids.add(UUID.randomUUID().toString());
        }
        assertThat(me.put("/api/chats/recent-order", Map.of("ids", ids)).status()).isEqualTo(400);
    }
}
