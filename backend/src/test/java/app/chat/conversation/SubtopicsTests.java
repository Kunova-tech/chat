package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import tools.jackson.databind.JsonNode;

/** 话题、工作组里的子话题（ADR-0037）：成员跟着上一级走，工作组里的子话题别人看不到。 */
class SubtopicsTests extends IntegrationTest {

    @Autowired
    ConversationAccess access;

    /** 老板建的选人频道 Report，Amy、Ben 在里面；Marketing 里有 Amy，「活动」是整个频道的话题 */
    record Report(String teamId, String id, String marketing, String event, ApiClient boss, String bossId,
                  ApiClient amy, String amyId, ApiClient ben, String benId) {
    }

    private Report report() {
        var boss = employee("Boss");
        var amy = employee("Amy");
        var ben = employee("Ben");
        var teamId = createTeam("Subtopics", boss, amy, ben);
        var id = created(boss.post("/api/teams/" + teamId + "/channels",
            Map.of("name", "Report", "isPrivate", true, "memberIds", List.of(idOf(amy), idOf(ben)))));
        var marketing = created(boss.post("/api/conversations/" + id + "/workgroups",
            Map.of("name", "Marketing", "memberIds", List.of(idOf(amy)))));
        var event = created(boss.post("/api/conversations/" + id + "/topics", Map.of("name", "活动")));
        return new Report(teamId, id, marketing, event, boss, idOf(boss), amy, idOf(amy), ben, idOf(ben));
    }

    private static String created(ApiClient.Response res) {
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static ApiClient.Response topic(ApiClient client, String parentId, String name) {
        return client.post("/api/conversations/" + parentId + "/topics", Map.of("name", name));
    }

    private static JsonNode get(ApiClient client, String id) {
        return client.get("/api/conversations/" + id).json();
    }

    private static int see(ApiClient client, String id) {
        return client.get("/api/conversations/" + id).status();
    }

    private static List<String> memberIds(JsonNode conversation) {
        var ids = new ArrayList<String>();
        conversation.path("memberIds").forEach(id -> ids.add(id.asString()));
        return ids;
    }

    private static int send(ApiClient client, String id, String text) {
        return client.post("/api/conversations/" + id + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", text)).status();
    }

    private static List<String> listed(ApiClient client, String teamId) {
        return client.get("/api/teams/" + teamId + "/conversations").json().findValuesAsString("id");
    }

    @Test
    void subtopicsOfAWorkgroupStayInsideTheWorkgroup() {
        var r = report();
        // 工作组里的普通成员就能开，不用频道主
        var res = topic(r.amy(), r.marketing(), "周报");
        var weekly = created(res);
        assertThat(res.json().path("parentId").asString()).isEqualTo(r.marketing());
        assertThat(res.json().path("parentName").asString()).isEqualTo("Marketing");
        assertThat(res.json().path("channelId").asString()).isEqualTo(r.id());
        assertThat(res.json().path("channelName").asString()).isEqualTo("Report");
        assertThat(res.json().path("parentWorkgroup").asBoolean()).isTrue();
        assertThat(res.json().path("workgroup").asBoolean()).isFalse();
        assertThat(res.json().path("isPrivate").asBoolean()).isTrue();
        assertThat(memberIds(res.json())).containsExactlyInAnyOrder(r.bossId(), r.amyId());
        assertThat(send(r.amy(), weekly, "独一无二的市场部周报")).isEqualTo(201);

        // Ben 在频道里、不在工作组：当它不存在，列表、搜索里都没有，也开不了、发不了、加不进去
        assertThat(see(r.ben(), weekly)).isEqualTo(404);
        assertThat(r.ben().get("/api/conversations/" + weekly + "/messages").status()).isEqualTo(404);
        assertThat(send(r.ben(), weekly, "偷看")).isEqualTo(404);
        assertThat(topic(r.ben(), r.marketing(), "偷开").status()).isEqualTo(404);
        assertThat(r.ben().post("/api/conversations/" + weekly + "/join", null).status()).isEqualTo(404);
        assertThat(listed(r.ben(), r.teamId())).doesNotContain(weekly, r.marketing());
        assertThat(listed(r.amy(), r.teamId())).contains(weekly);
        // Ben 被重新拉进频道一次，也不会带进工作组的子话题
        assertThat(r.boss().delete("/api/conversations/" + r.id() + "/members/" + r.benId()).status()).isEqualTo(204);
        assertThat(r.boss().post("/api/conversations/" + r.id() + "/members", Map.of("userIds", List.of(r.benId())))
            .status()).isEqualTo(200);
        assertThat(see(r.ben(), weekly)).isEqualTo(404);
        assertThat(see(r.ben(), r.event())).isEqualTo(200);

        // 通知、搜索里显示的名字三段都写
        assertThat(access.briefs(List.of(UUID.fromString(weekly))).get(UUID.fromString(weekly)).name())
            .isEqualTo("Report › Marketing › 周报");
    }

    @Test
    void membersFollowTheWorkgroupInAndOut() {
        var r = report();
        var weekly = created(topic(r.amy(), r.marketing(), "周报"));
        var members = "/api/conversations/" + r.marketing() + "/members";

        // 拉进工作组就进子话题，移出就离开（包括自己开的子话题）
        assertThat(r.boss().post(members, Map.of("userIds", List.of(r.benId()))).status()).isEqualTo(200);
        assertThat(see(r.ben(), weekly)).isEqualTo(200);
        var bens = created(topic(r.ben(), r.marketing(), "Ben 开的"));
        assertThat(r.boss().delete(members + "/" + r.benId()).status()).isEqualTo(204);
        assertThat(see(r.ben(), weekly)).isEqualTo(404);
        assertThat(see(r.ben(), bens)).isEqualTo(404);
        assertThat(memberIds(get(r.boss(), bens))).containsExactlyInAnyOrder(r.bossId(), r.amyId());

        // 子话题自己不能加人、移人、退出
        assertThat(r.boss().post("/api/conversations/" + weekly + "/members", Map.of("userIds", List.of(r.benId())))
            .code()).isEqualTo("topic_members");
        assertThat(r.boss().delete("/api/conversations/" + weekly + "/members/" + r.amyId()).code())
            .isEqualTo("topic_members");
        assertThat(r.amy().post("/api/conversations/" + weekly + "/leave", null).code()).isEqualTo("topic_members");

        // 频道转给 Ben：Ben 进工作组，也进里面的子话题
        assertThat(r.boss().put("/api/conversations/" + r.id() + "/owner", Map.of("userId", r.benId())).status())
            .isEqualTo(200);
        assertThat(see(r.ben(), weekly)).isEqualTo(200);

        // 移出频道：工作组、话题和它们的子话题都离开
        var venue = created(topic(r.amy(), r.event(), "场地"));
        assertThat(r.ben().delete("/api/conversations/" + r.id() + "/members/" + r.amyId()).status()).isEqualTo(204);
        assertThat(see(r.amy(), weekly)).isEqualTo(404);
        assertThat(see(r.amy(), venue)).isEqualTo(404);

        // 移出团队也一样
        assertThat(companyAdmin().delete("/api/teams/" + r.teamId() + "/members/" + r.bossId()).status())
            .isEqualTo(204);
        assertThat(see(r.boss(), weekly)).isEqualTo(404);
        assertThat(see(r.boss(), venue)).isEqualTo(404);
    }

    @Test
    void subtopicsOfATopicAreForTheWholeChannelAndOnlyOneLevelDeep() {
        var r = report();
        var venue = created(topic(r.amy(), r.event(), "场地"));
        assertThat(memberIds(get(r.ben(), venue))).containsExactlyInAnyOrder(r.bossId(), r.amyId(), r.benId());
        assertThat(get(r.ben(), venue).path("parentWorkgroup").asBoolean()).isFalse();

        // 后来进频道的人也进子话题
        var dan = employee("Dan");
        assertThat(companyAdmin().post("/api/teams/" + r.teamId() + "/members",
            Map.of("userIds", List.of(idOf(dan)), "role", "member")).status()).isEqualTo(200);
        assertThat(r.boss().post("/api/conversations/" + r.id() + "/members", Map.of("userIds", List.of(idOf(dan))))
            .status()).isEqualTo(200);
        assertThat(see(dan, venue)).isEqualTo(200);

        // 只多一层；同一级里不能重名，别的话题、工作组里可以同名
        assertThat(topic(r.boss(), venue, "再下一层").code()).isEqualTo("not_a_channel");
        assertThat(r.boss().post("/api/conversations/" + r.event() + "/workgroups",
            Map.of("name", "组", "memberIds", List.of())).code()).isEqualTo("not_a_channel");
        assertThat(topic(r.boss(), r.event(), "场地").code()).isEqualTo("topic_name_taken");
        assertThat(topic(r.boss(), r.marketing(), "场地").status()).isEqualTo(201);

        // 频道设成只有管理的人能开话题：话题里的子话题也跟着，工作组里照样都能开
        assertThat(r.boss().patch("/api/conversations/" + r.id(), Map.of("topicPolicy", "managers")).status())
            .isEqualTo(200);
        assertThat(topic(r.amy(), r.event(), "预算").status()).isEqualTo(403);
        assertThat(topic(r.boss(), r.event(), "预算").status()).isEqualTo(201);
        assertThat(topic(r.amy(), r.marketing(), "素材").status()).isEqualTo(201);
    }

    @Test
    void whoManagesASubtopicAndWhatClosingTheParentDoes() {
        var r = report();
        var event = created(topic(r.amy(), r.id(), "Amy 的话题"));
        var sub = created(topic(r.ben(), event, "Ben 的子话题"));
        // 开子话题的人、开上一级话题的人、频道主都能管；别人不行
        assertThat(r.ben().patch("/api/conversations/" + sub, Map.of("name", "一")).status()).isEqualTo(200);
        assertThat(r.amy().patch("/api/conversations/" + sub, Map.of("name", "二")).status()).isEqualTo(200);
        assertThat(r.boss().patch("/api/conversations/" + sub, Map.of("name", "三")).status()).isEqualTo(200);
        var bosses = created(topic(r.boss(), r.event(), "老板的"));
        assertThat(r.amy().patch("/api/conversations/" + bosses, Map.of("name", "改")).status()).isEqualTo(403);
        assertThat(r.amy().delete("/api/conversations/" + bosses).status()).isEqualTo(403);

        // 上一级关闭：子话题里只有能管上一级的人能发、能再开；开子话题的 Ben 也不行。重新打开就恢复
        assertThat(r.amy().patch("/api/conversations/" + event, Map.of("closed", true)).status()).isEqualTo(200);
        assertThat(send(r.ben(), sub, "发不了")).isEqualTo(403);
        assertThat(topic(r.ben(), event, "开不了").status()).isEqualTo(403);
        assertThat(send(r.amy(), sub, "能发")).isEqualTo(201);
        assertThat(r.amy().patch("/api/conversations/" + event, Map.of("closed", false)).status()).isEqualTo(200);
        assertThat(send(r.ben(), sub, "又能发了")).isEqualTo(201);

        // 删上一级，子话题一起删；删工作组也一样
        assertThat(r.amy().delete("/api/conversations/" + event).status()).isEqualTo(204);
        assertThat(see(r.ben(), sub)).isEqualTo(404);
        var weekly = created(topic(r.amy(), r.marketing(), "周报"));
        assertThat(r.boss().delete("/api/conversations/" + r.marketing()).status()).isEqualTo(204);
        assertThat(see(r.amy(), weekly)).isEqualTo(404);
        assertThat(listed(r.boss(), r.teamId())).doesNotContain(sub, weekly);
    }

    @Test
    void eachPersonOrdersTheSubtopics() {
        var r = report();
        var a = created(topic(r.amy(), r.marketing(), "A"));
        var b = created(topic(r.amy(), r.marketing(), "B"));
        var url = "/api/conversations/" + r.marketing() + "/topic-order";
        assertThat(r.amy().put(url, Map.of("ids", List.of(b, a))).status()).isEqualTo(204);
        assertThat(get(r.amy(), b).path("recentPosition").asDouble()).isEqualTo(1);
        assertThat(get(r.boss(), b).path("recentPosition").isNull()).isTrue();
        assertThat(r.amy().put(url, Map.of("ids", List.of(r.event()))).status()).isEqualTo(404);
        assertThat(r.ben().put(url, Map.of("ids", List.of(a))).status()).isEqualTo(404);
        assertThat(r.amy().put("/api/conversations/" + a + "/topic-order", Map.of("ids", List.of())).code())
            .isEqualTo("not_a_channel");
    }
}
