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

/** 团队的「频道」手动排序：每个人排自己的，每个团队分开，和聊天的「最近」互不影响。 */
class ChannelOrderTests extends IntegrationTest {

    private static String channel(ApiClient leader, String teamId, String name) {
        var res = leader.post("/api/teams/" + teamId + "/channels", Map.of("name", name));
        assertThat(res.status()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static JsonNode find(ApiClient me, String path, String id) {
        for (var c : me.get(path).json()) {
            if (c.path("id").asString().equals(id)) {
                return c;
            }
        }
        throw new AssertionError("no " + id + " in " + path);
    }

    private static Double position(ApiClient me, String teamId, String id) {
        var p = find(me, "/api/teams/" + teamId + "/conversations", id).path("recentPosition");
        return p.isNull() || p.isMissingNode() ? null : p.asDouble();
    }

    private static String defaultChannel(ApiClient me, String teamId) {
        for (var c : me.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    @Test
    void channelsAreOrderedPerTeamAndPerPerson() throws Exception {
        var leader = employee("负责人");
        var other = employee("同事");
        var team = createTeam("排序组", leader, other);
        var general = defaultChannel(leader, team);
        var a = channel(leader, team, "甲频道");
        var b = channel(leader, team, "乙频道");

        try (var socket = StompTestClient.connect(port, leader)) {
            var res = leader.put("/api/teams/" + team + "/channel-order", Map.of("ids", List.of(b, general, a)));
            assertThat(res.status()).isEqualTo(204);
            var event = socket.withinOneSecond("channels.order");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("teamId").asString()).isEqualTo(team);
            var ids = new ArrayList<String>();
            event.path("data").path("ids").forEach(n -> ids.add(n.asString()));
            assertThat(ids).containsExactly(b, general, a);
        }
        assertThat(position(leader, team, b)).isEqualTo(1.0);
        assertThat(position(leader, team, general)).isEqualTo(2.0);
        assertThat(position(leader, team, a)).isEqualTo(3.0);
        // 别人看到的不变
        assertThat(position(other, team, general)).isNull();

        // 下一次只发两个：没发的清空
        leader.put("/api/teams/" + team + "/channel-order", Map.of("ids", List.of(a, b)));
        assertThat(position(leader, team, general)).isNull();
        assertThat(position(leader, team, a)).isEqualTo(1.0);
    }

    @Test
    void clearingOneListLeavesTheOthersAlone() {
        var me = employee("我");
        var friend = employee("朋友");
        var chat = me.post("/api/chats", Map.of("userIds", List.of(idOf(friend)))).json().path("id").asString();
        var team1 = createTeam("一组", me);
        var team2 = createTeam("二组", me);
        var c1 = defaultChannel(me, team1);
        var c2 = defaultChannel(me, team2);

        me.put("/api/chats/recent-order", Map.of("ids", List.of(chat)));
        me.put("/api/teams/" + team1 + "/channel-order", Map.of("ids", List.of(c1)));
        me.put("/api/teams/" + team2 + "/channel-order", Map.of("ids", List.of(c2)));

        // 排一个团队不清别的团队、不清「最近」
        assertThat(position(me, team2, c2)).isEqualTo(1.0);
        assertThat(find(me, "/api/chats", chat).path("recentPosition").asDouble()).isEqualTo(1.0);

        assertThat(me.delete("/api/teams/" + team1 + "/channel-order").status()).isEqualTo(204);
        assertThat(position(me, team1, c1)).isNull();
        assertThat(position(me, team2, c2)).isEqualTo(1.0);

        // 「最近」回到按时间排也不碰频道
        assertThat(me.delete("/api/chats/recent-order").status()).isEqualTo(204);
        assertThat(find(me, "/api/chats", chat).path("recentPosition").isNull()).isTrue();
        assertThat(position(me, team2, c2)).isEqualTo(1.0);
    }

    @Test
    void aPinnedChannelInTheListIsUnpinned() {
        var me = employee("置顶的人");
        var team = createTeam("置顶组", me);
        var general = defaultChannel(me, team);
        var a = channel(me, team, "甲频道");
        me.put("/api/conversations/" + a + "/pin", Map.of("pinned", true));

        me.put("/api/teams/" + team + "/channel-order", Map.of("ids", List.of(general, a)));
        var row = find(me, "/api/teams/" + team + "/conversations", a);
        assertThat(row.path("pinned").asBoolean()).isFalse();
        assertThat(row.path("recentPosition").asDouble()).isEqualTo(2.0);
    }

    @Test
    void outsidersWrongChannelsChatsAndRepeatsAreRejected() {
        var leader = employee("负责人");
        var member = employee("成员");
        var team = createTeam("检查组", leader, member);
        var general = defaultChannel(leader, team);
        var otherTeam = createTeam("别的组", leader);
        var elsewhere = defaultChannel(leader, otherTeam);

        // 不在团队：404
        var stranger = employee("外人");
        assertThat(stranger.put("/api/teams/" + team + "/channel-order", Map.of("ids", List.of(general))).status())
            .isEqualTo(404);
        assertThat(stranger.delete("/api/teams/" + team + "/channel-order").status()).isEqualTo(404);

        // 别的团队的频道、不存在的：404
        assertThat(leader.put("/api/teams/" + team + "/channel-order", Map.of("ids", List.of(general, elsewhere))).status())
            .isEqualTo(404);
        assertThat(leader.put("/api/teams/" + team + "/channel-order",
            Map.of("ids", List.of(UUID.randomUUID().toString()))).status()).isEqualTo(404);

        // 聊天、重复：400
        var chat = leader.post("/api/chats", Map.of("userIds", List.of(idOf(member)))).json().path("id").asString();
        var withChat = leader.put("/api/teams/" + team + "/channel-order", Map.of("ids", List.of(general, chat)));
        assertThat(withChat.status()).isEqualTo(400);
        assertThat(withChat.code()).isEqualTo("invalid_channel_order");
        assertThat(leader.put("/api/teams/" + team + "/channel-order", Map.of("ids", List.of(general, general))).status())
            .isEqualTo(400);
        assertThat(position(leader, team, general)).isNull();
    }
}
