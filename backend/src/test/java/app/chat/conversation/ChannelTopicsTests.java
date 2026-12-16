package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 频道下面的话题（V42）：开话题、成员跟着频道、改名换图标关闭、谁能开、删除。 */
class ChannelTopicsTests extends IntegrationTest {

    record Team(String id, ApiClient leader, String leaderId, ApiClient member, String memberId, ApiClient other,
                String otherId) {
    }

    private Team team() {
        var leader = employee("Leader");
        var member = employee("Member");
        var other = employee("Other");
        var teamId = createTeam("Topics", leader, member, other);
        return new Team(teamId, leader, idOf(leader), member, idOf(member), other, idOf(other));
    }

    private static String channel(ApiClient client, String teamId, String name, List<String> memberIds) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        body.put("isPrivate", true);
        body.put("memberIds", memberIds);
        var res = client.post("/api/teams/" + teamId + "/channels", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static ApiClient.Response topic(ApiClient client, String channelId, String name, String icon) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        if (icon != null) {
            body.put("icon", icon);
        }
        return client.post("/api/conversations/" + channelId + "/topics", body);
    }

    private static String topicId(ApiClient client, String channelId, String name) {
        var res = topic(client, channelId, name, null);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static List<String> memberIds(JsonNode conversation) {
        var ids = new ArrayList<String>();
        conversation.path("memberIds").forEach(id -> ids.add(id.asString()));
        return ids;
    }

    private static ApiClient.Response send(ApiClient client, String conversationId, String text) {
        return client.post("/api/conversations/" + conversationId + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", text));
    }

    private static String general(Team t) {
        for (var c : t.leader().get("/api/teams/" + t.id() + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    @Test
    void membersOfTheChannelOpenTopicsAndEveryoneInTheChannelIsIn() {
        var t = team();
        var channelId = channel(t.leader(), t.id(), "AIOS", List.of(t.memberId()));

        // 频道里的普通成员也能开话题，带一个表情图标
        var res = topic(t.member(), channelId, " 需求讨论 ", "💡");
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var created = res.json();
        var topicId = created.path("id").asString();
        assertThat(created.path("parentId").asString()).isEqualTo(channelId);
        assertThat(created.path("name").asString()).isEqualTo("需求讨论");
        assertThat(created.path("topicIcon").asString()).isEqualTo("💡");
        assertThat(created.path("type").asString()).isEqualTo("channel");
        assertThat(created.path("isPrivate").asBoolean()).isTrue();
        assertThat(memberIds(created)).containsExactlyInAnyOrder(t.leaderId(), t.memberId());

        // 话题出现在团队的会话列表里；不在频道里的人看不到（404）
        var listed = t.leader().get("/api/teams/" + t.id() + "/conversations").json().findValuesAsString("id");
        assertThat(listed).contains(topicId);
        assertThat(t.other().get("/api/conversations/" + topicId).status()).isEqualTo(404);
        assertThat(topic(t.other(), channelId, "偷看", null).status()).isEqualTo(404);

        // 同一个频道里不能重名（不分大小写），别的频道可以；话题下面不能再开话题；名字和图标要像样
        assertThat(topic(t.leader(), channelId, "需求讨论", null).code()).isEqualTo("topic_name_taken");
        var otherChannel = channel(t.leader(), t.id(), "Other", List.of());
        assertThat(topic(t.leader(), otherChannel, "需求讨论", null).status()).isEqualTo(201);
        assertThat(topic(t.leader(), topicId, "子话题", null).code()).isEqualTo("not_a_channel");
        assertThat(topic(t.leader(), channelId, "  ", null).status()).isEqualTo(400);
        assertThat(topic(t.leader(), channelId, "坏图标", "ab").status()).isEqualTo(400);
        // 和频道同名的话题可以（话题名只在自己的频道里查）
        assertThat(topic(t.leader(), channelId, "Other", null).status()).isEqualTo(201);

        // 在话题里聊天：频道成员都能发
        assertThat(send(t.leader(), topicId, "登录页再改一下").status()).isEqualTo(201);
        assertThat(send(t.other(), topicId, "我也想说").status()).isEqualTo(404);
    }

    @Test
    void topicMembersFollowTheChannel() {
        var t = team();
        var channelId = channel(t.leader(), t.id(), "项目", List.of(t.memberId()));
        var topicId = topicId(t.leader(), channelId, "Bug 跟进");

        // 拉进频道就在话题里；话题不能单独加人、移人、退出
        assertThat(t.leader().post("/api/conversations/" + channelId + "/members",
            Map.of("userIds", List.of(t.otherId()))).status()).isEqualTo(200);
        assertThat(memberIds(t.other().get("/api/conversations/" + topicId).json())).contains(t.otherId());
        assertThat(t.leader().post("/api/conversations/" + topicId + "/members",
            Map.of("userIds", List.of(t.otherId()))).code()).isEqualTo("topic_members");
        assertThat(t.leader().delete("/api/conversations/" + topicId + "/members/" + t.otherId()).code())
            .isEqualTo("topic_members");
        assertThat(t.other().post("/api/conversations/" + topicId + "/leave", null).code()).isEqualTo("topic_members");

        // 移出频道、退出频道：话题也一起看不到了
        assertThat(t.leader().delete("/api/conversations/" + channelId + "/members/" + t.otherId()).status())
            .isEqualTo(204);
        assertThat(t.other().get("/api/conversations/" + topicId).status()).isEqualTo(404);
        assertThat(t.member().post("/api/conversations/" + channelId + "/leave", null).status()).isEqualTo(204);
        assertThat(t.member().get("/api/conversations/" + topicId).status()).isEqualTo(404);
        assertThat(memberIds(t.leader().get("/api/conversations/" + topicId).json()))
            .containsExactly(t.leaderId());
    }

    @Test
    void topicsInTheDefaultChannelFollowTheTeam() {
        var t = team();
        var generalId = general(t);
        var topicId = topicId(t.member(), generalId, "闲聊");
        assertThat(memberIds(t.other().get("/api/conversations/" + topicId).json()))
            .contains(t.leaderId(), t.memberId(), t.otherId());

        // 新进团队的普通成员不自动进默认频道和它的话题，负责人拉进默认频道后话题跟着有；新进的负责人自动进
        var newcomer = employee("Newcomer");
        var admin = companyAdmin();
        assertThat(admin.post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(idOf(newcomer)), "role", "member")).status()).isEqualTo(200);
        assertThat(newcomer.get("/api/conversations/" + topicId).status()).isEqualTo(403);
        assertThat(t.leader().post("/api/conversations/" + generalId + "/members",
            Map.of("userIds", List.of(idOf(newcomer)))).status()).isEqualTo(200);
        assertThat(newcomer.get("/api/conversations/" + topicId).status()).isEqualTo(200);
        var newLeader = employee("New leader");
        assertThat(admin.post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(idOf(newLeader)), "role", "admin")).status()).isEqualTo(200);
        assertThat(newLeader.get("/api/conversations/" + topicId).status()).isEqualTo(200);
        assertThat(admin.delete("/api/teams/" + t.id() + "/members/" + t.otherId()).status()).isEqualTo(204);
        assertThat(t.other().get("/api/conversations/" + topicId).status()).isEqualTo(404);
    }

    @Test
    void theOpenerAndChannelManagersRenameCloseAndDelete() {
        var t = team();
        var channelId = channel(t.leader(), t.id(), "AIOS", List.of(t.memberId(), t.otherId()));
        var topicId = topicId(t.member(), channelId, "上线计划");

        // 开话题的人能改名、换图标；频道里别的普通成员 403
        assertThat(t.other().patch("/api/conversations/" + topicId, Map.of("name", "改个名")).status())
            .isEqualTo(403);
        var renamed = t.member().patch("/api/conversations/" + topicId, Map.of("name", "上线 12 月", "icon", "🚀"));
        assertThat(renamed.status()).as(renamed.body()).isEqualTo(200);
        assertThat(renamed.json().path("name").asString()).isEqualTo("上线 12 月");
        assertThat(renamed.json().path("topicIcon").asString()).isEqualTo("🚀");
        // 话题没有说明、公告模式、谁能开话题；频道不能关闭（图标频道也能换，见 ChannelIconTests）
        assertThat(t.member().patch("/api/conversations/" + topicId, Map.of("postPolicy", "leaders")).code())
            .isEqualTo("not_a_channel");
        assertThat(t.leader().patch("/api/conversations/" + channelId, Map.of("closed", true)).code())
            .isEqualTo("not_a_topic");

        // 频道的管理者（建频道的负责人）关闭话题：只有能管它的人还能发言，留一条系统消息
        var closed = t.leader().patch("/api/conversations/" + topicId, Map.of("closed", true));
        assertThat(closed.json().path("closed").asBoolean()).isTrue();
        assertThat(send(t.other(), topicId, "还能说吗").status()).isEqualTo(403);
        assertThat(send(t.member(), topicId, "开的人还能说").status()).isEqualTo(201);
        assertThat(send(t.leader(), topicId, "管理的人也能").status()).isEqualTo(201);
        var lines = t.leader().get("/api/conversations/" + topicId + "/messages").json().path("messages");
        var events = new ArrayList<String>();
        lines.forEach(m -> events.add(m.path("systemEvent").path("type").asString()));
        assertThat(events).contains("topic_renamed", "topic_closed");
        assertThat(t.leader().patch("/api/conversations/" + topicId, Map.of("closed", false)).status()).isEqualTo(200);
        assertThat(send(t.other(), topicId, "又能说了").status()).isEqualTo(201);

        // 删话题：别的成员 403，开的人可以；频道还在
        assertThat(t.other().delete("/api/conversations/" + topicId).status()).isEqualTo(403);
        assertThat(t.member().delete("/api/conversations/" + topicId).status()).isEqualTo(204);
        assertThat(t.member().get("/api/conversations/" + topicId).status()).isEqualTo(404);
        assertThat(t.member().get("/api/conversations/" + channelId).status()).isEqualTo(200);
    }

    private static Map<String, JsonNode> positions(ApiClient client, String teamId) {
        var byId = new HashMap<String, JsonNode>();
        client.get("/api/teams/" + teamId + "/conversations").json()
            .forEach(c -> byId.put(c.path("id").asString(), c.path("recentPosition")));
        return byId;
    }

    @Test
    void eachPersonOrdersTheTopicsOfAChannelAndChannelOrderLeavesThemAlone() {
        var t = team();
        var channelId = channel(t.leader(), t.id(), "AIOS", List.of(t.memberId()));
        var a = topicId(t.leader(), channelId, "A");
        var b = topicId(t.leader(), channelId, "B");
        var c = topicId(t.leader(), channelId, "C");

        // 我把 C 拖到最上面：只有我的顺序变了
        assertThat(t.member().put("/api/conversations/" + channelId + "/topic-order", Map.of("ids", List.of(c, a, b)))
            .status()).isEqualTo(204);
        var mine = positions(t.member(), t.id());
        assertThat(mine.get(c).asDouble()).isEqualTo(1);
        assertThat(mine.get(a).asDouble()).isEqualTo(2);
        assertThat(mine.get(b).asDouble()).isEqualTo(3);
        assertThat(positions(t.leader(), t.id()).get(c).isNull()).isTrue();

        // 排频道（只能排频道，话题 id 不算）不会把话题的顺序清掉
        var general = general(t);
        assertThat(t.member().put("/api/teams/" + t.id() + "/channel-order", Map.of("ids", List.of(channelId, general)))
            .status()).isEqualTo(204);
        assertThat(positions(t.member(), t.id()).get(c).asDouble()).isEqualTo(1);
        assertThat(t.member().put("/api/teams/" + t.id() + "/channel-order", Map.of("ids", List.of(c))).status())
            .isEqualTo(404);
        assertThat(t.member().delete("/api/teams/" + t.id() + "/channel-order").status()).isEqualTo(204);
        assertThat(positions(t.member(), t.id()).get(c).asDouble()).isEqualTo(1);

        // 只给一部分排：没给的回到没位置（排在最上面）
        assertThat(t.member().put("/api/conversations/" + channelId + "/topic-order", Map.of("ids", List.of(b, a)))
            .status()).isEqualTo(204);
        mine = positions(t.member(), t.id());
        assertThat(mine.get(c).isNull()).isTrue();
        assertThat(mine.get(b).asDouble()).isEqualTo(1);

        // 规则：重复 400；别的频道的话题、频道本身 404；拿话题当频道 400；不在频道里 404
        var url = "/api/conversations/" + channelId + "/topic-order";
        assertThat(t.member().put(url, Map.of("ids", List.of(a, a))).code()).isEqualTo("invalid_topic_order");
        assertThat(t.member().put(url, Map.of("ids", List.of(channelId))).status()).isEqualTo(404);
        assertThat(t.member().put("/api/conversations/" + a + "/topic-order", Map.of("ids", List.of())).code())
            .isEqualTo("not_a_channel");
        assertThat(t.other().put(url, Map.of("ids", List.of(a))).status()).isEqualTo(404);
    }

    @Test
    void channelManagersCanLimitWhoOpensTopicsAndDeletingTheChannelDeletesThem() {
        var t = team();
        var channelId = channel(t.leader(), t.id(), "AIOS", List.of(t.memberId()));

        // 只有能管频道的人能开话题：普通成员 403，也改不了这个设置
        assertThat(t.member().patch("/api/conversations/" + channelId, Map.of("topicPolicy", "managers")).status())
            .isEqualTo(403);
        var limited = t.leader().patch("/api/conversations/" + channelId, Map.of("topicPolicy", "managers"));
        assertThat(limited.json().path("topicPolicy").asString()).isEqualTo("managers");
        assertThat(topic(t.member(), channelId, "我想开", null).status()).isEqualTo(403);
        var topicId = topicId(t.leader(), channelId, "负责人开的");
        assertThat(t.leader().patch("/api/conversations/" + channelId, Map.of("topicPolicy", "bad")).status())
            .isEqualTo(400);

        // 频道公告模式只管频道本身：频道里普通成员不能发，话题里照样能发
        assertThat(t.leader().patch("/api/conversations/" + channelId, Map.of("postPolicy", "leaders")).status())
            .isEqualTo(200);
        assertThat(send(t.member(), channelId, "频道里能发吗").status()).isEqualTo(403);
        assertThat(send(t.member(), topicId, "能发吗").status()).isEqualTo(201);
        assertThat(send(t.leader(), topicId, "公告").status()).isEqualTo(201);

        // 删频道：话题一起没了
        assertThat(t.leader().delete("/api/conversations/" + channelId).status()).isEqualTo(204);
        assertThat(t.leader().get("/api/conversations/" + topicId).status()).isEqualTo(404);
    }
}
