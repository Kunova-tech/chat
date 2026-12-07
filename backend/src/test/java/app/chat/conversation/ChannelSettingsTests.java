package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 频道设置（改名、说明、公告模式）：只有负责人能改，每改一项留一条系统消息；公告模式下只有负责人能发消息。 */
class ChannelSettingsTests extends IntegrationTest {

    record Team(String id, ApiClient leader, String leaderId, ApiClient member, String memberId, String general) {
    }

    private Team team() {
        var leader = employee("Leader");
        var member = employee("Member");
        var teamId = createTeam("Studio", leader, member);
        return new Team(teamId, leader, idOf(leader), member, idOf(member), defaultChannel(leader, teamId));
    }

    private static String defaultChannel(ApiClient client, String teamId) {
        for (var c : client.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    private static ApiClient.Response patch(ApiClient client, String id, Map<String, Object> body) {
        return client.patch("/api/conversations/" + id, body);
    }

    private static Map<String, Object> body(Object... pairs) {
        var map = new HashMap<String, Object>();
        for (int i = 0; i < pairs.length; i += 2) {
            map.put((String) pairs[i], pairs[i + 1]);
        }
        return map;
    }

    private static ApiClient.Response send(ApiClient client, String id, String text) {
        return client.post("/api/conversations/" + id + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", text));
    }

    private static List<JsonNode> systemMessages(ApiClient client, String id) {
        var result = new ArrayList<JsonNode>();
        client.get("/api/conversations/" + id + "/messages").json().path("messages").forEach(m -> {
            if (!m.path("systemEvent").isNull() && !m.path("systemEvent").isMissingNode()) {
                result.add(m);
            }
        });
        return result;
    }

    @Test
    void leaderRenamesChannelAndEveryoneSeesIt() throws Exception {
        var t = team();
        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            var res = patch(t.leader(), t.general(), body("name", "  公告栏  "));
            assertThat(res.status()).as(res.body()).isEqualTo(200);
            assertThat(res.json().path("name").asString()).isEqualTo("公告栏");
            assertThat(res.json().path("postPolicy").asString()).isEqualTo("everyone");

            var created = memberSocket.await("message.created");
            assertThat(created).isNotNull();
            var message = created.path("data");
            assertThat(message.path("systemEvent").path("type").asString()).isEqualTo("channel_renamed");
            assertThat(message.path("systemEvent").path("name").asString()).isEqualTo("公告栏");
            assertThat(message.path("senderId").asString()).isEqualTo(t.leaderId());
            assertThat(message.path("body").asString()).isEmpty();

            var changed = memberSocket.await("conversation.changed");
            assertThat(changed).isNotNull();
            assertThat(changed.path("conversationId").asString()).isEqualTo(t.general());
            assertThat(changed.path("data").path("name").asString()).isEqualTo("公告栏");
            assertThat(changed.path("data").path("topic").isNull()).isTrue();
            assertThat(changed.path("data").path("postPolicy").asString()).isEqualTo("everyone");
        }
        assertThat(t.member().get("/api/conversations/" + t.general()).json().path("name").asString()).isEqualTo("公告栏");
        // 名字没变：什么都不做，不占号
        var seq = t.leader().get("/api/conversations/" + t.general()).json().path("lastSeq").asLong();
        assertThat(patch(t.leader(), t.general(), body("name", "公告栏")).status()).isEqualTo(200);
        assertThat(t.leader().get("/api/conversations/" + t.general()).json().path("lastSeq").asLong()).isEqualTo(seq);
    }

    @Test
    void topicCanBeSetAndCleared() {
        var t = team();
        var set = patch(t.leader(), t.general(), body("topic", "重要通知发这里"));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(set.json().path("topic").asString()).isEqualTo("重要通知发这里");

        var cleared = patch(t.leader(), t.general(), body("topic", null));
        assertThat(cleared.status()).as(cleared.body()).isEqualTo(200);
        assertThat(cleared.json().path("topic").isNull()).isTrue();
        // 空字符串也是清空；已经是空的就不再留系统消息
        assertThat(patch(t.leader(), t.general(), body("topic", "  ")).status()).isEqualTo(200);

        var events = systemMessages(t.member(), t.general());
        assertThat(events).hasSize(2);
        assertThat(events).allSatisfy(m ->
            assertThat(m.path("systemEvent").path("type").asString()).isEqualTo("topic_changed"));
        // 不带 topic 就不改它
        patch(t.leader(), t.general(), body("topic", "又写上了"));
        var renamed = patch(t.leader(), t.general(), body("name", "大厅"));
        assertThat(renamed.json().path("topic").asString()).isEqualTo("又写上了");
    }

    @Test
    void severalChangesAtOnceLeaveOneLineEachInOrder() {
        var t = team();
        var res = patch(t.leader(), t.general(), body("name", "公告", "topic", "说明", "postPolicy", "leaders"));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var types = systemMessages(t.member(), t.general()).stream()
            .map(m -> m.path("systemEvent").path("type").asString()).toList();
        assertThat(types).containsExactly("channel_renamed", "topic_changed", "post_policy_changed");
        var last = systemMessages(t.member(), t.general()).getLast();
        assertThat(last.path("systemEvent").path("postPolicy").asString()).isEqualTo("leaders");
    }

    @Test
    void membersCannotChangeChannelSettings() {
        var t = team();
        var res = patch(t.member(), t.general(), body("name", "我的"));
        assertThat(res.status()).isEqualTo(403);
        assertThat(res.code()).isEqualTo("forbidden");
        assertThat(patch(t.member(), t.general(), body("postPolicy", "leaders")).status()).isEqualTo(403);

        // 不在团队里的人（包括没进团队的公司管理员）：当它不存在
        assertThat(patch(employee("Outsider"), t.general(), body("name", "x")).status()).isEqualTo(404);
        assertThat(patch(companyAdmin(), t.general(), body("name", "x")).status()).isEqualTo(404);
        assertThat(patch(t.leader(), UUID.randomUUID().toString(), body("name", "x")).status()).isEqualTo(404);

        // 在团队里的公司管理员可以改
        var boss = companyAdmin();
        var withBoss = createTeam("Ops", null, boss);
        var res2 = patch(boss, defaultChannel(boss, withBoss), body("name", "运营"));
        assertThat(res2.status()).as(res2.body()).isEqualTo(200);
    }

    @Test
    void chatsAreNotChannels() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var dm = ann.post("/api/chats", Map.of("userIds", List.of(idOf(ben)))).json().path("id").asString();
        var group = ann.post("/api/chats", Map.of("userIds", List.of(idOf(ben), idOf(cat)))).json().path("id").asString();
        for (var id : List.of(dm, group)) {
            var res = patch(ann, id, body("name", "x"));
            assertThat(res.status()).isEqualTo(400);
            assertThat(res.code()).isEqualTo("not_a_channel");
        }
        // 不是成员就当它不存在
        assertThat(patch(employee("Spy"), group, body("name", "x")).status()).isEqualTo(404);
    }

    @Test
    void namesMustBeUniqueAndFieldsHaveLimits() {
        var t = team();
        assertThat(t.leader().post("/api/teams/" + t.id() + "/channels", Map.of("name", "设计")).status())
            .isEqualTo(201);
        var taken = patch(t.leader(), t.general(), body("name", "设计"));
        assertThat(taken.status()).isEqualTo(409);
        assertThat(taken.code()).isEqualTo("channel_name_taken");

        for (var bad : List.of(body("name", ""), body("name", "   "), body("name", null), body("name", "x".repeat(65)),
            body("topic", "y".repeat(201)), body("postPolicy", "nobody"))) {
            var res = patch(t.leader(), t.general(), bad);
            assertThat(res.status()).as(bad.toString()).isEqualTo(400);
            assertThat(res.code()).isEqualTo("validation_failed");
        }
        assertThat(patch(t.leader(), t.general(), body("name", "x".repeat(64))).status()).isEqualTo(200);
        assertThat(patch(t.leader(), t.general(), body("topic", "y".repeat(200))).status()).isEqualTo(200);
    }

    @Test
    void announcementModeBlocksMembersButNotLeaders() throws Exception {
        var t = team();
        var before = send(t.member(), t.general(), "之前说的话").json();

        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            var on = patch(t.leader(), t.general(), body("postPolicy", "leaders"));
            assertThat(on.status()).as(on.body()).isEqualTo(200);
            assertThat(on.json().path("postPolicy").asString()).isEqualTo("leaders");
            var created = memberSocket.await("message.created");
            assertThat(created.path("data").path("systemEvent").path("type").asString()).isEqualTo("post_policy_changed");
            assertThat(created.path("data").path("systemEvent").path("postPolicy").asString()).isEqualTo("leaders");
            assertThat(memberSocket.await("conversation.changed").path("data").path("postPolicy").asString())
                .isEqualTo("leaders");
        }
        assertThat(t.member().get("/api/conversations/" + t.general()).json().path("postPolicy").asString())
            .isEqualTo("leaders");

        var blocked = send(t.member(), t.general(), "我也想说");
        assertThat(blocked.status()).isEqualTo(403);
        assertThat(blocked.code()).isEqualTo("announcement_only");
        var reply = t.member().post("/api/conversations/" + t.general() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "回复", "replyToId", before.path("id").asString()));
        assertThat(reply.code()).isEqualTo("announcement_only");

        var notice = send(t.leader(), t.general(), "周五放假");
        assertThat(notice.status()).isEqualTo(201);
        // 成员还能点表情
        var reacted = t.member().post("/api/messages/" + notice.json().path("id").asString() + "/reactions",
            Map.of("emoji", "👍"));
        assertThat(reacted.status()).as(reacted.body()).isEqualTo(200);

        // 别的频道不受影响；关掉以后成员又能发
        var other = t.leader().post("/api/teams/" + t.id() + "/channels", Map.of("name", "闲聊")).json()
            .path("id").asString();
        t.member().post("/api/conversations/" + other + "/join", Map.of());
        assertThat(send(t.member(), other, "这里可以").status()).isEqualTo(201);
        assertThat(patch(t.leader(), t.general(), body("postPolicy", "everyone")).status()).isEqualTo(200);
        assertThat(send(t.member(), t.general(), "又能说话了").status()).isEqualTo(201);
    }

    @Test
    void defaultChannelStaysDefaultAfterRename() {
        var t = team();
        assertThat(patch(t.leader(), t.general(), body("name", "大厅")).status()).isEqualTo(200);
        var view = t.member().get("/api/conversations/" + t.general()).json();
        assertThat(view.path("isDefault").asBoolean()).isTrue();
        assertThat(t.member().post("/api/conversations/" + t.general() + "/leave", null).code())
            .isEqualTo("cannot_leave");

        var newcomer = employee("Newcomer");
        var added = companyAdmin().post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(idOf(newcomer)), "role", "member"));
        assertThat(added.status()).as(added.body()).isLessThan(300);
        assertThat(defaultChannel(newcomer, t.id())).isEqualTo(t.general());
        assertThat(newcomer.get("/api/conversations/" + t.general()).json().path("name").asString()).isEqualTo("大厅");
    }

    @Test
    void addingAndRemovingMembersLeavesLinesInDefaultChannel() throws Exception {
        var t = team();
        // 建团队时给的负责人和成员不写提示
        assertThat(systemMessages(t.member(), t.general())).isEmpty();

        var newcomer = employee("Newcomer");
        var newcomerId = idOf(newcomer);
        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            var added = companyAdmin().post("/api/teams/" + t.id() + "/members",
                Map.of("userIds", List.of(newcomerId), "role", "member"));
            assertThat(added.status()).as(added.body()).isLessThan(300);
            var created = memberSocket.await("message.created");
            assertThat(created).isNotNull();
            var data = created.path("data");
            assertThat(data.path("systemEvent").path("type").asString()).isEqualTo("member_joined");
            assertThat(data.path("systemEvent").path("userId").asString()).isEqualTo(newcomerId);
            assertThat(data.path("senderId").asString()).isEqualTo(newcomerId);
            assertThat(data.path("body").asString()).isEmpty();
        }
        // 新人自己也看得到这一行；他的未读不受影响
        var seen = systemMessages(newcomer, t.general());
        assertThat(seen).hasSize(1);
        assertThat(seen.getFirst().path("systemEvent").path("type").asString()).isEqualTo("member_joined");
        assertThat(newcomer.get("/api/conversations/" + t.general()).json().path("unreadCount").asLong()).isZero();
        assertThat(t.member().get("/api/conversations/" + t.general()).json().path("unreadCount").asLong()).isZero();

        // 已经在里面的人再加一次：不重复写
        companyAdmin().post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(newcomerId), "role", "member"));
        assertThat(systemMessages(t.member(), t.general())).hasSize(1);

        try (var leaderSocket = StompTestClient.connect(port, t.leader())) {
            var removed = companyAdmin().delete("/api/teams/" + t.id() + "/members/" + newcomerId);
            assertThat(removed.status()).as(removed.body()).isLessThan(300);
            var created = leaderSocket.await("message.created");
            assertThat(created).isNotNull();
            assertThat(created.path("data").path("systemEvent").path("type").asString()).isEqualTo("member_left");
            assertThat(created.path("data").path("systemEvent").path("userId").asString()).isEqualTo(newcomerId);
            assertThat(created.path("data").path("senderId").asString()).isEqualTo(newcomerId);
        }
        var types = systemMessages(t.member(), t.general()).stream()
            .map(m -> m.path("systemEvent").path("type").asString()).toList();
        assertThat(types).containsExactly("member_joined", "member_left");
        // 被移出的人看不到了
        assertThat(newcomer.get("/api/conversations/" + t.general()).status()).isEqualTo(404);
    }

    @Test
    void deletingATeamWithMemberLinesDoesNotFail() {
        var t = team();
        var newcomer = employee("Newcomer");
        companyAdmin().post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(idOf(newcomer)), "role", "member"));
        var deleted = companyAdmin().delete("/api/teams/" + t.id());
        assertThat(deleted.status()).as(deleted.body()).isLessThan(300);
        assertThat(t.member().get("/api/conversations/" + t.general()).status()).isEqualTo(404);
    }

    @Test
    void createChannelHasTheSameLimitsAsPatchAndStripsTopic() {
        var t = team();
        var base = "/api/teams/" + t.id() + "/channels";
        var longName = t.leader().post(base, Map.of("name", "x".repeat(65)));
        assertThat(longName.status()).isEqualTo(400);
        assertThat(longName.code()).isEqualTo("validation_failed");
        var longTopic = t.leader().post(base, Map.of("name", "ok", "topic", "y".repeat(201)));
        assertThat(longTopic.status()).isEqualTo(400);
        assertThat(longTopic.code()).isEqualTo("validation_failed");

        var edge = t.leader().post(base, Map.of("name", "x".repeat(64), "topic", "  " + "y".repeat(198) + "  "));
        assertThat(edge.status()).as(edge.body()).isEqualTo(201);
        assertThat(edge.json().path("topic").asString()).isEqualTo("y".repeat(198));
        var blank = t.leader().post(base, Map.of("name", "空说明", "topic", "   "));
        assertThat(blank.status()).isEqualTo(201);
        assertThat(blank.json().path("topic").isNull()).isTrue();
    }

    @Test
    void settingsLinesDoNotCountAsUnreadAndAreReadOnly() {
        var t = team();
        send(t.leader(), t.general(), "先说一句");
        var before = t.member().get("/api/conversations/" + t.general()).json();

        assertThat(patch(t.leader(), t.general(),
            body("name", "公告栏", "topic", "说明文字", "postPolicy", "leaders")).status()).isEqualTo(200);

        var after = t.member().get("/api/conversations/" + t.general()).json();
        assertThat(after.path("unreadCount").asLong()).isEqualTo(before.path("unreadCount").asLong());
        assertThat(after.path("mentionCount").asLong()).isEqualTo(before.path("mentionCount").asLong());
        assertThat(after.path("lastSeq").asLong()).isEqualTo(before.path("lastSeq").asLong() + 3);
        var hits = t.member().get("/api/search?q=" + URLEncoder.encode("公告栏", StandardCharsets.UTF_8));
        assertThat(hits.json().path("results").size()).isZero();

        var line = systemMessages(t.member(), t.general()).getFirst().path("id").asString();
        assertThat(t.member().post("/api/messages/" + line + "/reactions", Map.of("emoji", "👍")).code())
            .isEqualTo("system_message");
        assertThat(t.leader().delete("/api/messages/" + line).code()).isEqualTo("system_message");
    }
}
