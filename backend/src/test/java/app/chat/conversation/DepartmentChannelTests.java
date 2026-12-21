package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * 部门频道（V69）：管理员给部门连一个默认频道或选人的频道，部门里的人自动在里面；
 * 有人进部门就进频道（和它的团队），离开部门就退出频道（团队不动）。标准频道、话题不能连。
 */
class DepartmentChannelTests extends IntegrationTest {

    @Test
    void peopleFollowTheirDepartmentIntoAndOutOfItsChannel() {
        var leader = employee("Leader");
        var teamId = createTeam("Dept channel", leader);
        var channel = channel(leader, teamId, "设计组", true);
        var standard = channel(leader, teamId, "公告", false);
        var admin = companyAdmin();
        var tag = UUID.randomUUID().toString().substring(0, 8);
        var design = department(admin, "Design " + tag);
        var other = department(admin, "Ops " + tag);

        // 连之前就在部门里的人：连上时一起加进去（先进团队）
        var early = employee("Early");
        move(admin, design, early);
        assertThat(early.get("/api/conversations/" + channel).status()).isEqualTo(404);
        var linked = admin.put("/api/admin/departments/" + design + "/channel", Map.of("channelId", channel));
        assertThat(linked.status()).as(linked.body()).isEqualTo(200);
        assertThat(linked.json().path("added").asInt()).isEqualTo(1);
        assertThat(linked.json().path("link").path("channelName").asString()).isEqualTo("设计组");
        assertThat(early.get("/api/conversations/" + channel).status()).isEqualTo(200);
        assertThat(inTeam(early, teamId)).isTrue();

        // 一览里有这个连接；能选的频道里有默认频道和选人的频道，没有标准频道
        var overview = admin.get("/api/admin/department-channels").json();
        var linkedChannels = new java.util.ArrayList<String>();
        overview.path("links").forEach(l -> {
            if (l.path("departmentId").asString().equals(design)) {
                linkedChannels.add(l.path("channelId").asString());
            }
        });
        assertThat(linkedChannels).containsExactly(channel);
        var options = new java.util.ArrayList<String>();
        overview.path("options").forEach(o -> options.add(o.path("channelId").asString()));
        assertThat(options).contains(channel).doesNotContain(standard);

        // 标准频道不能连
        assertThat(admin.put("/api/admin/departments/" + other + "/channel", Map.of("channelId", standard)).code())
            .isEqualTo("channel_not_linkable");

        // 后来进部门的人也进去
        var late = employee("Late");
        move(admin, design, late);
        assertThat(late.get("/api/conversations/" + channel).status()).isEqualTo(200);

        // 离开部门：退出频道，还在团队里
        move(admin, other, early);
        assertThat(early.get("/api/conversations/" + channel).status()).isEqualTo(404);
        assertThat(inTeam(early, teamId)).isTrue();

        // 取消连接以后进部门的人不进频道；已经在里面的不动
        var unlinked = new HashMap<String, Object>();
        unlinked.put("channelId", null);
        assertThat(admin.put("/api/admin/departments/" + design + "/channel", unlinked).status()).isEqualTo(200);
        var after = employee("After");
        move(admin, design, after);
        assertThat(after.get("/api/conversations/" + channel).status()).isEqualTo(404);
        assertThat(late.get("/api/conversations/" + channel).status()).isEqualTo(200);

        // 不是管理员：管理接口一律当不存在（404）
        assertThat(late.put("/api/admin/departments/" + design + "/channel", Map.of("channelId", channel)).status())
            .isEqualTo(404);
    }

    private static String channel(ApiClient leader, String teamId, String name, boolean isPrivate) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        body.put("isPrivate", isPrivate);
        body.put("memberIds", List.of());
        var res = leader.post("/api/teams/" + teamId + "/channels", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static String department(ApiClient admin, String name) {
        var res = admin.post("/api/admin/departments", Map.of("nameEn", name));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static void move(ApiClient admin, String departmentId, ApiClient person) {
        var res = admin.post("/api/admin/departments/" + departmentId + "/members", Map.of("userIds", List.of(idOf(person))));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
    }

    private static boolean inTeam(ApiClient person, String teamId) {
        for (var t : person.get("/api/teams").json()) {
            if (t.path("id").asString().equals(teamId)) {
                return true;
            }
        }
        return false;
    }
}
