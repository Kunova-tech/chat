package app.chat.team;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * 管理后台「团队」页的数字（/api/admin/teams/{id}/stats 和 /files）：只有本公司管理员能看；
 * 管理员不在团队里只拿到数字，频道列表和最近的文件是 null（ADR-0019），加进团队以后才有。
 */
class TeamOverviewTests extends IntegrationTest {

    private static String defaultChannel(ApiClient client, String teamId) {
        for (var c : client.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    private static void say(ApiClient client, String conversation, String body) {
        var request = new HashMap<String, Object>();
        request.put("clientMsgId", UUID.randomUUID().toString());
        request.put("body", body);
        var res = client.post("/api/conversations/" + conversation + "/messages", request);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
    }

    @Test
    void adminSeesNumbersAndOnlyMembersSeeNames() {
        var lead = employee("Lead");
        var amy = employee("Amy");
        var teamId = createTeam("Overview", lead, amy);
        var general = defaultChannel(lead, teamId);
        say(lead, general, "hi");
        say(amy, general, "hello");
        // 话题里的消息算进它所在的频道
        var topic = lead.post("/api/conversations/" + general + "/topics", Map.of("name", "需求")).json().path("id").asString();
        say(lead, topic, "in a topic");
        var up = lead.upload("/api/drive/files?channelId=" + general, "plan.pdf", "application/pdf", new byte[12]);
        assertThat(up.status()).as(up.body()).isEqualTo(201);

        // 员工看不了
        assertThat(amy.get("/api/admin/teams/" + teamId + "/stats").status()).isIn(403, 404);
        assertThat(amy.get("/api/admin/teams/" + teamId + "/files").status()).isIn(403, 404);

        // 不在团队里的管理员：只有数字
        var boss = companyAdmin();
        var stats = boss.get("/api/admin/teams/" + teamId + "/stats?zone=Asia/Kuala_Lumpur");
        assertThat(stats.status()).as(stats.body()).isEqualTo(200);
        var days = stats.json().path("days");
        assertThat(days.size()).isEqualTo(7);
        assertThat(days.get(6).asLong()).isEqualTo(3);
        assertThat(stats.json().path("channels").asInt()).isEqualTo(1);
        assertThat(stats.json().path("activeChannels").asInt()).isEqualTo(1);
        assertThat(stats.json().path("channelList").isNull()).isTrue();
        var files = boss.get("/api/admin/teams/" + teamId + "/files");
        assertThat(files.status()).as(files.body()).isEqualTo(200);
        assertThat(files.json().path("files").asLong()).isEqualTo(1);
        assertThat(files.json().path("used").asLong()).isGreaterThanOrEqualTo(12);
        long kinds = 0;
        for (var kind : List.of("video", "image", "document", "other")) {
            kinds += files.json().path("kinds").path(kind).asLong();
        }
        assertThat(kinds).isEqualTo(12);
        assertThat(files.json().path("recent").isNull()).isTrue();

        // 把自己加进团队（和默认频道）以后：看得到频道和最近的文件
        var added = boss.post("/api/teams/" + teamId + "/members", Map.of("userIds", List.of(idOf(boss)), "role", "member"));
        assertThat(added.status()).as(added.body()).isEqualTo(200);
        // 列表里只有他在的频道：还没进「综合」时是空的
        assertThat(boss.get("/api/admin/teams/" + teamId + "/stats").json().path("channelList").size()).isZero();
        var joined = lead.post("/api/conversations/" + general + "/members", Map.of("userIds", List.of(idOf(boss))));
        assertThat(joined.status()).as(joined.body()).isEqualTo(200);
        var list = boss.get("/api/admin/teams/" + teamId + "/stats").json().path("channelList");
        assertThat(list.size()).isEqualTo(1);
        assertThat(list.get(0).path("isDefault").asBoolean()).isTrue();
        assertThat(list.get(0).path("weekMessages").asLong()).isEqualTo(3);
        var recent = boss.get("/api/admin/teams/" + teamId + "/files").json().path("recent");
        assertThat(recent.size()).isEqualTo(1);
        assertThat(recent.get(0).path("name").asString()).isEqualTo("plan.pdf");
        assertThat(recent.get(0).path("createdByName").asString()).isEqualTo("Lead");

        // 别家公司的团队：404
        var other = companyAdmin();
        assertThat(other.get("/api/admin/teams/" + UUID.randomUUID() + "/stats").status()).isEqualTo(404);
        assertThat(other.get("/api/admin/teams/" + UUID.randomUUID() + "/files").status()).isEqualTo(404);
    }

    @Test
    void storageRowsCarryAvatarField() {
        employee("NoPhoto");
        var usage = companyAdmin().get("/api/admin/drive-usage");
        assertThat(usage.status()).as(usage.body()).isEqualTo(200);
        assertThat(usage.json().path("rows").get(0).has("avatarUrl")).isTrue();
    }
}
