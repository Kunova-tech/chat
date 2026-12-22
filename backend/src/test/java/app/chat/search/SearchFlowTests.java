package app.chat.search;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 搜索只搜自己在的会话；撤回的不出现；% 和 _ 按普通字符搜；附件文件名也能搜到。 */
class SearchFlowTests extends IntegrationTest {

    record Team(String id, ApiClient admin, ApiClient member, String general) {
    }

    private Team team() {
        var admin = signedUp(uniqueEmail("admin"), "Admin");
        var member = signedUp(uniqueEmail("member"), "Member");
        var teamId = createTeam("Search", admin, member);
        String general = null;
        for (var c : admin.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                general = c.path("id").asString();
            }
        }
        return new Team(teamId, admin, member, general);
    }

    private static JsonNode send(ApiClient client, String conversationId, String body) {
        var res = client.post("/api/conversations/" + conversationId + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", body));
        assertThat(res.status()).isEqualTo(201);
        return res.json();
    }

    private static ApiClient.Response search(ApiClient client, String teamId, String q, String extra) {
        return client.get("/api/search?q=" + URLEncoder.encode(q, StandardCharsets.UTF_8) + extra);
    }

    private static List<String> bodies(JsonNode page) {
        var result = new ArrayList<String>();
        page.path("results").forEach(r -> result.add(r.path("body").asString()));
        return result;
    }

    @Test
    void findsMessagesInMyConversationsNewestFirst() {
        var t = team();
        send(t.admin(), t.general(), "季度报告初稿");
        send(t.admin(), t.general(), "午饭吃什么");
        send(t.member(), t.general(), "季度报告定稿了");

        var page = search(t.member(), t.id(), "季度报告", "").json();
        assertThat(bodies(page)).containsExactly("季度报告定稿了", "季度报告初稿");
        var first = page.path("results").get(0);
        assertThat(first.path("conversationId").asString()).isEqualTo(t.general());
        assertThat(first.path("seq").asLong()).isPositive();
        assertThat(page.path("hasMore").asBoolean()).isFalse();
        // 不分大小写
        send(t.admin(), t.general(), "Deploy on Friday");
        assertThat(bodies(search(t.member(), t.id(), "deploy", "").json())).containsExactly("Deploy on Friday");
    }

    @Test
    void privateChannelsAndRecalledMessagesStayHidden() {
        var t = team();
        var secret = t.admin().post("/api/teams/" + t.id() + "/channels",
            Map.of("name", "leads", "isPrivate", true)).json().path("id").asString();
        send(t.admin(), secret, "预算 秘密");
        var recalled = send(t.admin(), t.general(), "预算 撤回");
        send(t.admin(), t.general(), "预算 公开");
        t.admin().delete("/api/messages/" + recalled.path("id").asString());

        assertThat(bodies(search(t.member(), t.id(), "预算", "").json())).containsExactly("预算 公开");
        assertThat(bodies(search(t.admin(), t.id(), "预算", "").json())).containsExactly("预算 公开", "预算 秘密");
        // 只在某个会话里搜
        assertThat(bodies(search(t.admin(), t.id(), "预算", "&conversationId=" + secret).json()))
            .containsExactly("预算 秘密");
    }

    @Test
    void wildcardsAreSearchedLiterally() {
        var t = team();
        send(t.admin(), t.general(), "完成 100% 了");
        send(t.admin(), t.general(), "完成 1000 了");
        send(t.admin(), t.general(), "file_name");
        send(t.admin(), t.general(), "filename");
        assertThat(bodies(search(t.member(), t.id(), "100%", "").json())).containsExactly("完成 100% 了");
        assertThat(bodies(search(t.member(), t.id(), "file_", "").json())).containsExactly("file_name");
    }

    @Test
    void pagesWithACursor() {
        var t = team();
        for (int i = 1; i <= 5; i++) {
            send(t.admin(), t.general(), "第 " + i + " 条 周报");
        }
        var first = search(t.member(), t.id(), "周报", "&limit=2").json();
        assertThat(bodies(first)).containsExactly("第 5 条 周报", "第 4 条 周报");
        assertThat(first.path("hasMore").asBoolean()).isTrue();
        var last = first.path("results").get(1).path("messageId").asString();
        var second = search(t.member(), t.id(), "周报", "&limit=2&before=" + last).json();
        assertThat(bodies(second)).containsExactly("第 3 条 周报", "第 2 条 周报");
    }

    /** 翻页时上一页最后一条所在的团队被删了：带着那条的时间接着翻，不漏掉后面的 */
    @Test
    void keepsPagingAfterTheLastHitIsDeleted() {
        var older = team();
        var doomed = createTeam("Doomed", older.admin(), older.member());
        String general = null;
        for (var c : older.admin().get("/api/teams/" + doomed + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                general = c.path("id").asString();
            }
        }
        send(older.admin(), older.general(), "盘点 旧的");
        send(older.admin(), general, "盘点 新的");
        var first = search(older.member(), null, "盘点", "&limit=1").json();
        assertThat(bodies(first)).containsExactly("盘点 新的");
        var last = first.path("results").get(0);
        assertThat(companyAdmin().delete("/api/teams/" + doomed).status()).isEqualTo(204);

        var before = "&limit=1&before=" + last.path("messageId").asString();
        var next = search(older.member(), null, "盘点", before + "&beforeAt=" + last.path("createdAt").asString());
        assertThat(next.status()).as(next.body()).isEqualTo(200);
        assertThat(bodies(next.json())).containsExactly("盘点 旧的");
        // 旧页面只给 id：说明白，不当成没有更多了
        assertThat(search(older.member(), null, "盘点", before).code()).isEqualTo("search_cursor_gone");
    }

    @Test
    void findsAttachmentsByFileName() {
        var t = team();
        var id = t.admin().upload("/api/conversations/" + t.general() + "/attachments", "Q4-roadmap.pdf",
            "application/pdf", "%PDF-1.7".getBytes(StandardCharsets.UTF_8)).json().path("id").asString();
        t.admin().post("/api/conversations/" + t.general() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "", "attachmentIds", List.of(id)));
        var page = search(t.member(), t.id(), "roadmap", "").json();
        assertThat(page.path("results").size()).isEqualTo(1);
        assertThat(page.path("results").get(0).path("fileName").asString()).isEqualTo("Q4-roadmap.pdf");
    }

    @Test
    void outsidersFindNothingAndEmptyQueriesAreRejected() {
        var t = team();
        send(t.admin(), t.general(), "报告 内部");
        var stranger = signedUp(uniqueEmail("stranger"), "Stranger");
        var res = search(stranger, t.id(), "报告", "");
        assertThat(res.status()).isEqualTo(200);
        assertThat(res.json().path("results").size()).isZero();
        assertThat(search(t.member(), t.id(), "   ", "").status()).isEqualTo(400);
        assertThat(search(t.member(), t.id(), "x".repeat(101), "").status()).isEqualTo(400);
        assertThat(client().get("/api/search?q=a").status()).isEqualTo(401);
    }

    @Test
    void searchFindsChatsAndChannels() {
        var t = team();
        var ann = employee("Ann");
        var ben = employee("Ben");
        var spy = employee("Spy");
        var benId = ben.get("/api/me").json().path("id").asString();
        var dm = ann.post("/api/chats", Map.of("userIds", List.of(benId))).json().path("id").asString();
        send(ann, dm, "银杏 私聊内容");
        send(t.admin(), t.general(), "银杏 频道内容");
        // 别的团队的频道，ann 不在
        var other = signedUp(uniqueEmail("other"), "Other");
        var otherTeam = createTeam("Other", other);
        for (var c : other.get("/api/teams/" + otherTeam + "/conversations").json()) {
            send(other, c.path("id").asString(), "银杏 别队频道");
        }

        var mine = search(ann, t.id(), "银杏", "").json();
        assertThat(bodies(mine)).containsExactly("银杏 私聊内容");
        assertThat(mine.path("results").get(0).has("teamId")).isTrue();
        assertThat(mine.path("results").get(0).path("teamId").isNull()).isTrue();

        var member = search(t.member(), t.id(), "银杏", "").json();
        assertThat(bodies(member)).containsExactly("银杏 频道内容");
        assertThat(member.path("results").get(0).path("teamId").asString()).isEqualTo(t.id());

        // 私聊双方都搜得到；别人搜不到私聊
        assertThat(bodies(search(ben, t.id(), "银杏", "").json())).containsExactly("银杏 私聊内容");
        assertThat(bodies(search(spy, t.id(), "银杏", "").json())).isEmpty();
    }

    @Test
    void adminNotInTeamCannotSearchItsChannels() {
        var t = team();
        var boss = employee("Boss");
        accounts.makeSuperadmin(UUID.fromString(boss.get("/api/me").json().path("id").asString()));
        send(t.admin(), t.general(), "机密 频道词");
        assertThat(bodies(search(boss, t.id(), "机密", "").json())).isEmpty();
    }
}
