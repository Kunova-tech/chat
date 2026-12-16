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

/** 频道里的工作组（V62，ADR-0035）：频道主单独选人，员工只看得到自己的，频道主在每个工作组里。 */
class ChannelWorkgroupsTests extends IntegrationTest {

    record Team(String id, ApiClient boss, String bossId, ApiClient amy, String amyId, ApiClient ben, String benId,
                ApiClient cara, String caraId) {
    }

    private Team team() {
        var boss = employee("Boss");
        var amy = employee("Amy");
        var ben = employee("Ben");
        var cara = employee("Cara");
        var teamId = createTeam("Workgroups", boss, amy, ben, cara);
        return new Team(teamId, boss, idOf(boss), amy, idOf(amy), ben, idOf(ben), cara, idOf(cara));
    }

    /** 老板建的选人频道 Report，Amy、Ben、Cara 都在里面 */
    private static String report(Team t) {
        var body = new HashMap<String, Object>();
        body.put("name", "Report");
        body.put("isPrivate", true);
        body.put("memberIds", List.of(t.amyId(), t.benId(), t.caraId()));
        var res = t.boss().post("/api/teams/" + t.id() + "/channels", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static ApiClient.Response workgroup(ApiClient client, String channelId, String name, List<String> memberIds) {
        return client.post("/api/conversations/" + channelId + "/workgroups", Map.of("name", name, "memberIds", memberIds));
    }

    private static String workgroupId(ApiClient client, String channelId, String name, List<String> memberIds) {
        var res = workgroup(client, channelId, name, memberIds);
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

    private static List<String> listed(ApiClient client, String teamId) {
        return client.get("/api/teams/" + teamId + "/conversations").json().findValuesAsString("id");
    }

    @Test
    void theOwnerOpensWorkgroupsAndOnlyThePickedPeopleSeeThem() {
        var t = team();
        var channelId = report(t);

        var res = workgroup(t.boss(), channelId, " Marketing ", List.of(t.amyId()));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var created = res.json();
        var marketing = created.path("id").asString();
        assertThat(created.path("workgroup").asBoolean()).isTrue();
        assertThat(created.path("parentId").asString()).isEqualTo(channelId);
        assertThat(created.path("name").asString()).isEqualTo("Marketing");
        assertThat(created.path("isPrivate").asBoolean()).isTrue();
        assertThat(memberIds(created)).containsExactlyInAnyOrder(t.bossId(), t.amyId());
        var it = workgroupId(t.boss(), channelId, "IT", List.of(t.benId()));

        // Amy 只看得到自己的工作组；Ben 看不到 Marketing（404，列表里也没有）
        assertThat(listed(t.amy(), t.id())).contains(marketing).doesNotContain(it);
        assertThat(listed(t.ben(), t.id())).contains(it).doesNotContain(marketing);
        assertThat(t.ben().get("/api/conversations/" + marketing).status()).isEqualTo(404);
        assertThat(send(t.amy(), marketing, "市场部周报").status()).isEqualTo(201);
        assertThat(send(t.ben(), marketing, "偷看").status()).isEqualTo(404);
        // 频道主每个都看得到
        assertThat(listed(t.boss(), t.id())).contains(marketing, it);

        // 话题照旧是整个频道的
        var topic = t.boss().post("/api/conversations/" + channelId + "/topics", Map.of("name", "公告"));
        assertThat(topic.json().path("workgroup").asBoolean()).isFalse();
        assertThat(memberIds(topic.json())).containsExactlyInAnyOrder(t.bossId(), t.amyId(), t.benId(), t.caraId());

        // 只有频道主能开；只能选频道里的人；工作组之间不能重名，和话题可以同名（员工看不到工作组，不能挡住他开话题）；工作组下面不能再开
        assertThat(workgroup(t.amy(), channelId, "Design", List.of()).status()).isEqualTo(403);
        var outsider = employee("Outsider");
        assertThat(workgroup(t.boss(), channelId, "Design", List.of(idOf(outsider))).code())
            .isEqualTo("not_channel_member");
        assertThat(workgroup(t.boss(), channelId, "公告", List.of()).status()).isEqualTo(201);
        assertThat(t.amy().post("/api/conversations/" + channelId + "/topics", Map.of("name", "Marketing")).status())
            .isEqualTo(201);
        assertThat(workgroup(t.boss(), channelId, "it", List.of()).code()).isEqualTo("topic_name_taken");
        assertThat(workgroup(t.boss(), marketing, "子组", List.of()).code()).isEqualTo("not_a_channel");
        assertThat(workgroup(t.boss(), channelId, "  ", List.of()).status()).isEqualTo(400);
        assertThat(workgroup(outsider, channelId, "Design", List.of()).status()).isEqualTo(404);

        // 默认频道归所有负责人，没有一个频道主：不能开工作组
        for (var c : t.boss().get("/api/teams/" + t.id() + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                assertThat(workgroup(t.boss(), c.path("id").asString(), "X", List.of()).code())
                    .isEqualTo("standard_channel");
            }
        }
    }

    @Test
    void onlyTheOwnerPicksWhoIsInAndLeavingTheChannelLeavesTheWorkgroups() {
        var t = team();
        var channelId = report(t);
        var marketing = workgroupId(t.boss(), channelId, "Marketing", List.of(t.amyId()));
        var path = "/api/conversations/" + marketing + "/members";

        // 进频道不会自动进工作组
        var dan = employee("Dan");
        assertThat(companyAdmin().post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(idOf(dan)), "role", "member")).status()).isEqualTo(200);
        assertThat(t.boss().post("/api/conversations/" + channelId + "/members",
            Map.of("userIds", List.of(idOf(dan)))).status()).isEqualTo(200);
        assertThat(dan.get("/api/conversations/" + marketing).status()).isEqualTo(404);

        // 频道主拉人、移人；员工不行；只能拉频道里的人
        assertThat(t.amy().post(path, Map.of("userIds", List.of(t.benId()))).status()).isEqualTo(403);
        assertThat(t.boss().post(path, Map.of("userIds", List.of(t.benId()))).status()).isEqualTo(200);
        assertThat(t.ben().get("/api/conversations/" + marketing).status()).isEqualTo(200);
        var outsider = employee("Outsider");
        assertThat(t.boss().post(path, Map.of("userIds", List.of(idOf(outsider)))).code())
            .isEqualTo("not_channel_member");
        assertThat(t.amy().delete(path + "/" + t.benId()).status()).isEqualTo(403);
        assertThat(t.boss().delete(path + "/" + t.benId()).status()).isEqualTo(204);
        assertThat(t.ben().get("/api/conversations/" + marketing).status()).isEqualTo(404);

        // 频道主移不掉，员工不能自己退
        assertThat(t.boss().delete(path + "/" + t.bossId()).code()).isEqualTo("is_owner");
        assertThat(t.amy().post("/api/conversations/" + marketing + "/leave", null).code()).isEqualTo("topic_members");

        // 改名、关闭只有频道主
        assertThat(t.amy().patch("/api/conversations/" + marketing, Map.of("name", "市场")).status()).isEqualTo(403);
        assertThat(t.boss().patch("/api/conversations/" + marketing, Map.of("name", "市场")).status()).isEqualTo(200);

        // 移出频道就离开工作组
        assertThat(t.boss().delete("/api/conversations/" + channelId + "/members/" + t.amyId()).status())
            .isEqualTo(204);
        assertThat(t.amy().get("/api/conversations/" + marketing).status()).isEqualTo(404);
        assertThat(memberIds(t.boss().get("/api/conversations/" + marketing).json())).containsExactly(t.bossId());
    }

    @Test
    void aNewOwnerJoinsEveryWorkgroupAndTheOldOneStaysAsAMember() {
        var t = team();
        var channelId = report(t);
        var marketing = workgroupId(t.boss(), channelId, "Marketing", List.of(t.amyId()));
        assertThat(send(t.amy(), marketing, "上周的周报").status()).isEqualTo(201);

        // 转给 Cara：她进了工作组、看得到以前的消息、能管；老板留着但成了普通成员
        assertThat(t.boss().put("/api/conversations/" + channelId + "/owner", Map.of("userId", t.caraId())).status())
            .isEqualTo(200);
        assertThat(t.cara().get("/api/conversations/" + marketing).status()).isEqualTo(200);
        assertThat(t.cara().get("/api/conversations/" + marketing + "/messages").json().path("messages").size())
            .isGreaterThan(0);
        assertThat(t.cara().post("/api/conversations/" + marketing + "/members",
            Map.of("userIds", List.of(t.benId()))).status()).isEqualTo(200);
        assertThat(t.boss().post("/api/conversations/" + marketing + "/members",
            Map.of("userIds", List.of(t.benId()))).status()).isEqualTo(403);
        assertThat(t.cara().delete("/api/conversations/" + marketing + "/members/" + t.bossId()).status())
            .isEqualTo(204);
        assertThat(t.boss().get("/api/conversations/" + marketing).status()).isEqualTo(404);
    }

    @Test
    void whenTheOwnerLeavesTheLeadersInTheChannelTakeOverTheWorkgroups() {
        var t = team();
        var channelId = report(t);
        var marketing = workgroupId(t.boss(), channelId, "Marketing", List.of(t.amyId()));
        // Ben 升成负责人，但不是频道主：看不到工作组
        assertThat(companyAdmin().patch("/api/teams/" + t.id() + "/members/" + t.benId(), Map.of("role", "admin"))
            .status()).isEqualTo(200);
        assertThat(t.ben().get("/api/conversations/" + marketing).status()).isEqualTo(404);

        // 老板退出频道：频道里的负责人 Ben 接手，进了工作组
        assertThat(t.boss().post("/api/conversations/" + channelId + "/leave", null).status()).isEqualTo(204);
        assertThat(t.ben().get("/api/conversations/" + marketing).status()).isEqualTo(200);
        assertThat(memberIds(t.ben().get("/api/conversations/" + marketing).json()))
            .containsExactlyInAnyOrder(t.amyId(), t.benId());
        assertThat(t.ben().post("/api/conversations/" + marketing + "/members",
            Map.of("userIds", List.of(t.caraId()))).status()).isEqualTo(200);

        // 之后才升成负责人的人也能管频道，跟着进每个工作组（不然他能管却看不到）
        var it = workgroupId(t.ben(), channelId, "IT", List.of());
        assertThat(t.amy().get("/api/conversations/" + it).status()).isEqualTo(404);
        assertThat(companyAdmin().patch("/api/teams/" + t.id() + "/members/" + t.amyId(), Map.of("role", "admin"))
            .status()).isEqualTo(200);
        assertThat(memberIds(t.amy().get("/api/conversations/" + it).json()))
            .containsExactlyInAnyOrder(t.amyId(), t.benId());
    }

    @Test
    void announcementModeOnlyCoversTheChannelItselfAndTheOwnerCanPost() {
        var t = team();
        var channelId = report(t);
        var marketing = workgroupId(t.boss(), channelId, "Marketing", List.of(t.amyId()));
        var topic = t.boss().post("/api/conversations/" + channelId + "/topics", Map.of("name", "公告")).json().path("id").asString();
        // 频道转给不是负责人的 Cara，再开公告模式
        assertThat(t.boss().put("/api/conversations/" + channelId + "/owner", Map.of("userId", t.caraId())).status())
            .isEqualTo(200);
        assertThat(t.cara().patch("/api/conversations/" + channelId, Map.of("postPolicy", "leaders")).status())
            .isEqualTo(200);

        // 频道本身：负责人和频道主能发，别人不能
        assertThat(send(t.cara(), channelId, "频道主发公告").status()).isEqualTo(201);
        assertThat(send(t.boss(), channelId, "负责人也能发").status()).isEqualTo(201);
        assertThat(send(t.amy(), channelId, "员工发不了").status()).isEqualTo(403);
        // 话题和工作组里大家照样能发
        assertThat(send(t.amy(), topic, "话题里能发").status()).isEqualTo(201);
        assertThat(send(t.amy(), marketing, "市场部日报").status()).isEqualTo(201);
    }
}
