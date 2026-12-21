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
 * 部门频道（V69）：管理员给部门选一个频道（部门的日报写在那里）。只记下用哪个频道，
 * 不把任何人加进频道或团队，也不把人移出去（用户定的：别乱拉人）。话题不能选。
 */
class DepartmentChannelTests extends IntegrationTest {

    @Test
    void linkingAChannelNeverAddsOrRemovesAnyone() {
        var leader = employee("Leader");
        var inside = employee("Inside");
        var teamId = createTeam("Dept channel", leader, inside);
        var channel = channel(leader, teamId, "设计组", true, List.of(idOf(inside)));
        var standard = channel(leader, teamId, "公告", false, List.of());
        var admin = companyAdmin();
        var tag = UUID.randomUUID().toString().substring(0, 8);
        var design = department(admin, "Design " + tag);
        var other = department(admin, "Ops " + tag);

        var outsider = employee("Outsider");
        move(admin, design, outsider);
        move(admin, design, inside);

        // 连上：不加人；页面上看得到部门里有 1 人不在频道里（收不到日报提醒）
        var linked = admin.put("/api/admin/departments/" + design + "/channel", Map.of("channelId", channel));
        assertThat(linked.status()).as(linked.body()).isEqualTo(200);
        assertThat(linked.json().path("link").path("channelName").asString()).isEqualTo("设计组");
        assertThat(linked.json().path("link").path("notInChannel").asInt()).isEqualTo(1);
        assertThat(outsider.get("/api/conversations/" + channel).status()).isEqualTo(404);
        assertThat(inTeam(outsider, teamId)).isFalse();

        // 后来进部门的人也不加
        var late = employee("Late");
        move(admin, design, late);
        assertThat(late.get("/api/conversations/" + channel).status()).isEqualTo(404);
        assertThat(inTeam(late, teamId)).isFalse();

        // 离开部门也不退出
        move(admin, other, inside);
        assertThat(inside.get("/api/conversations/" + channel).status()).isEqualTo(200);

        // 一览里有这个连接；全员频道也能选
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
        assertThat(options).contains(channel, standard);
        assertThat(admin.put("/api/admin/departments/" + other + "/channel", Map.of("channelId", standard)).status())
            .isEqualTo(200);

        // 取消
        var unlinked = new HashMap<String, Object>();
        unlinked.put("channelId", null);
        var off = admin.put("/api/admin/departments/" + design + "/channel", unlinked);
        assertThat(off.status()).isEqualTo(200);
        assertThat(off.json().path("link").isNull()).isTrue();

        // 不是管理员：管理接口一律当不存在（404）
        assertThat(late.put("/api/admin/departments/" + design + "/channel", Map.of("channelId", channel)).status())
            .isEqualTo(404);
    }

    private static String channel(ApiClient leader, String teamId, String name, boolean isPrivate, List<String> memberIds) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        body.put("isPrivate", isPrivate);
        body.put("memberIds", memberIds);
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
