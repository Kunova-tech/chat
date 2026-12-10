package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 标准频道（团队全员）和私密频道（拉进来的人）：建、加人、移人、删频道和权限。 */
class ChannelMembershipTests extends IntegrationTest {

    record Team(String id, ApiClient leader, String leaderId, ApiClient member, String memberId, ApiClient other,
                String otherId) {
    }

    private Team team() {
        var leader = employee("Leader");
        var member = employee("Member");
        var other = employee("Other");
        var teamId = createTeam("Channels", leader, member, other);
        return new Team(teamId, leader, idOf(leader), member, idOf(member), other, idOf(other));
    }

    private static ApiClient.Response create(ApiClient client, String teamId, String name, boolean isPrivate,
                                             List<String> memberIds) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        body.put("isPrivate", isPrivate);
        body.put("memberIds", memberIds);
        return client.post("/api/teams/" + teamId + "/channels", body);
    }

    private static String createId(ApiClient client, String teamId, String name, boolean isPrivate,
                                   List<String> memberIds) {
        var res = create(client, teamId, name, isPrivate, memberIds);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static List<String> memberIds(JsonNode conversation) {
        var ids = new java.util.ArrayList<String>();
        conversation.path("memberIds").forEach(id -> ids.add(id.asString()));
        return ids;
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
    void standardChannelHasEveryoneAndNewcomersJoinIt() {
        var t = team();
        var id = createId(t.leader(), t.id(), "公告", false, List.of());
        var view = t.member().get("/api/conversations/" + id).json();
        assertThat(view.path("isPrivate").asBoolean()).isFalse();
        assertThat(view.path("createdBy").asString()).isEqualTo(t.leaderId());
        assertThat(memberIds(view)).contains(t.leaderId(), t.memberId(), t.otherId());

        var newcomer = employee("Newcomer");
        var admin = companyAdmin();
        assertThat(admin.post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(idOf(newcomer)), "role", "member")).status()).isEqualTo(200);
        assertThat(newcomer.get("/api/conversations/" + id).status()).isEqualTo(200);

        // 标准频道不能单独加人、移人，也退不了
        assertThat(t.leader().post("/api/conversations/" + id + "/members",
            Map.of("userIds", List.of(t.memberId()))).code()).isEqualTo("standard_channel");
        assertThat(t.leader().delete("/api/conversations/" + id + "/members/" + t.memberId()).code())
            .isEqualTo("standard_channel");
        assertThat(t.member().post("/api/conversations/" + id + "/leave", null).code()).isEqualTo("cannot_leave");
    }

    @Test
    void privateChannelOnlyHasPickedPeopleAndHidesFromOthers() {
        var t = team();
        var id = createId(t.leader(), t.id(), "项目", true, List.of(t.memberId()));
        var view = t.leader().get("/api/conversations/" + id).json();
        assertThat(view.path("isPrivate").asBoolean()).isTrue();
        assertThat(memberIds(view)).containsExactlyInAnyOrder(t.leaderId(), t.memberId());

        // 没被拉进来的团队成员：当它不存在
        assertThat(t.other().get("/api/conversations/" + id).status()).isEqualTo(404);
        assertThat(t.other().get("/api/conversations/" + id + "/messages").status()).isEqualTo(404);
        assertThat(t.other().get("/api/teams/" + t.id() + "/conversations").json().findValuesAsString("id"))
            .doesNotContain(id);

        // 频道只能拉团队里的人：不在团队的同事 400（进团队在管理后台）
        var outsider = employee("Outsider");
        var body = new HashMap<String, Object>();
        body.put("name", "外人");
        body.put("isPrivate", true);
        body.put("memberIds", List.of(idOf(outsider)));
        assertThat(t.leader().post("/api/teams/" + t.id() + "/channels", body).code()).isEqualTo("not_team_member");
        assertThat(t.leader().post("/api/conversations/" + id + "/members", Map.of("userIds", List.of(idOf(outsider)))).code())
            .isEqualTo("not_team_member");
        assertThat(outsider.get("/api/teams/" + t.id() + "/conversations").status()).isEqualTo(404);
        // 新进团队的人不会自动进私密频道
        var newcomer = employee("Newcomer");
        companyAdmin().post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(idOf(newcomer)), "role", "member"));
        assertThat(newcomer.get("/api/conversations/" + id).status()).isEqualTo(404);
    }

    @Test
    void onlyManagersAddAndRemovePeople() throws Exception {
        var t = team();
        var id = createId(t.leader(), t.id(), "小组", true, List.of(t.memberId()));
        var membersPath = "/api/conversations/" + id + "/members";

        // 普通成员不能拉人、移人
        assertThat(t.member().post(membersPath, Map.of("userIds", List.of(t.otherId()))).status()).isEqualTo(403);
        assertThat(t.member().delete(membersPath + "/" + t.leaderId()).status()).isEqualTo(403);

        try (var otherSocket = StompTestClient.connect(port, t.other())) {
            assertThat(t.leader().post(membersPath, Map.of("userIds", List.of(t.otherId()))).status()).isEqualTo(200);
            assertThat(otherSocket.await("conversation.added").path("conversationId").asString()).isEqualTo(id);

            try (var memberSocket = StompTestClient.connect(port, t.member())) {
                assertThat(t.leader().delete(membersPath + "/" + t.otherId()).status()).isEqualTo(204);
                assertThat(otherSocket.await("conversation.removed").path("conversationId").asString()).isEqualTo(id);
                var members = memberSocket.await("conversation.members");
                assertThat(members.path("data").path("memberIds").size()).isEqualTo(2);
            }
        }
        assertThat(t.other().get("/api/conversations/" + id).status()).isEqualTo(404);
        // 再移一次、移一个不在里面的人：什么都不做
        assertThat(t.leader().delete(membersPath + "/" + t.otherId()).status()).isEqualTo(204);
    }

    @Test
    void creatorStillManagesAfterNoLongerLeader() {
        var t = team();
        var id = createId(t.leader(), t.id(), "建立人", true, List.of(t.memberId()));
        var admin = companyAdmin();
        assertThat(admin.patch("/api/teams/" + t.id() + "/members/" + t.leaderId(), Map.of("role", "member")).status())
            .isEqualTo(200);
        assertThat(t.leader().patch("/api/conversations/" + id, Map.of("name", "改名了")).status()).isEqualTo(200);
        assertThat(t.leader().post("/api/conversations/" + id + "/members",
            Map.of("userIds", List.of(t.otherId()))).status()).isEqualTo(200);
        // 不是负责人了：只能拉团队里的人，不能把外人带进团队
        var outsider = employee("Outsider");
        assertThat(t.leader().post("/api/conversations/" + id + "/members",
            Map.of("userIds", List.of(idOf(outsider)))).code()).isEqualTo("not_team_member");
        // 普通成员改不了别人的频道
        assertThat(t.member().patch("/api/conversations/" + id, Map.of("name", "我也想改")).status()).isEqualTo(403);
    }

    @Test
    void otherLeadersAreOrdinaryMembersOfSomeoneElsesChannel() {
        var t = team();
        var admin = companyAdmin();
        // other 也是负责人
        assertThat(admin.patch("/api/teams/" + t.id() + "/members/" + t.otherId(), Map.of("role", "admin")).status())
            .isEqualTo(200);
        var secret = createId(t.leader(), t.id(), "只给我", true, List.of(t.memberId()));
        var shared = createId(t.leader(), t.id(), "一起", true, List.of(t.otherId(), t.memberId()));
        var path = "/api/conversations/" + shared;

        // 没被拉进来的负责人、公司管理员：当它不存在
        assertThat(t.other().get("/api/conversations/" + secret).status()).isEqualTo(404);
        assertThat(t.other().patch("/api/conversations/" + secret, Map.of("name", "我来改")).status()).isEqualTo(404);
        assertThat(t.other().delete("/api/conversations/" + secret).status()).isEqualTo(404);
        assertThat(admin.get("/api/conversations/" + secret).status()).isEqualTo(404);

        // 被拉进来的负责人：能看、能发消息，但改名、拉人、移人、删频道都不行
        assertThat(t.other().post(path + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "你好")).status()).isEqualTo(201);
        assertThat(t.other().patch(path, Map.of("name", "我来改")).status()).isEqualTo(403);
        assertThat(t.other().post(path + "/members", Map.of("userIds", List.of(idOf(employee("Extra"))))).status())
            .isEqualTo(403);
        assertThat(t.other().delete(path + "/members/" + t.memberId()).status()).isEqualTo(403);
        assertThat(t.other().delete(path).status()).isEqualTo(403);

        // 建的人退出了：频道里的负责人接手，普通成员还是不行
        assertThat(t.leader().post(path + "/leave", null).status()).isEqualTo(204);
        assertThat(t.member().patch(path, Map.of("name", "成员改")).status()).isEqualTo(403);
        assertThat(t.other().patch(path, Map.of("name", "接手了")).status()).isEqualTo(200);
    }

    @Test
    void defaultChannelAddsAndRemovesTeamMembers() throws Exception {
        var t = team();
        var general = general(t);
        var membersPath = "/api/conversations/" + general + "/members";
        var newcomer = employee("Newcomer");
        var newcomerId = idOf(newcomer);

        // 不在团队的人拉不进默认频道
        assertThat(t.leader().post(membersPath, Map.of("userIds", List.of(newcomerId))).code()).isEqualTo("not_team_member");
        // 管理员把他加进团队（普通成员）：不会自动进默认频道
        assertThat(companyAdmin().post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(newcomerId), "role", "member")).status()).isEqualTo(200);
        assertThat(newcomer.get("/api/conversations/" + general).status()).isEqualTo(403);
        // 普通成员不能在默认频道里加人；负责人拉他进来
        assertThat(t.member().post(membersPath, Map.of("userIds", List.of(newcomerId))).status()).isEqualTo(403);
        var added = t.leader().post(membersPath, Map.of("userIds", List.of(newcomerId)));
        assertThat(added.status()).as(added.body()).isEqualTo(200);
        assertThat(memberIds(added.json())).contains(newcomerId);
        // 新进团队的负责人自动在默认频道里
        var newLeader = employee("New leader");
        assertThat(companyAdmin().post("/api/teams/" + t.id() + "/members",
            Map.of("userIds", List.of(idOf(newLeader)), "role", "admin")).status()).isEqualTo(200);
        assertThat(newLeader.get("/api/conversations/" + general).status()).isEqualTo(200);

        // 在默认频道里移除：只移出默认频道，人还在团队和别的频道里
        var project = createId(t.leader(), t.id(), "项目", true, List.of(newcomerId));
        assertThat(t.member().delete(membersPath + "/" + newcomerId).status()).isEqualTo(403);
        try (var socket = StompTestClient.connect(port, newcomer)) {
            assertThat(t.leader().delete(membersPath + "/" + newcomerId).status()).isEqualTo(204);
            assertThat(socket.await("conversation.removed").path("conversationId").asString()).isEqualTo(general);
        }
        assertThat(newcomer.get("/api/teams/" + t.id() + "/conversations").status()).isEqualTo(200);
        assertThat(newcomer.get("/api/conversations/" + general).status()).isEqualTo(403);
        assertThat(newcomer.get("/api/conversations/" + project).status()).isEqualTo(200);
        // 再在默认频道里加回来
        assertThat(t.leader().post(membersPath, Map.of("userIds", List.of(newcomerId))).status()).isEqualTo(200);
        assertThat(newcomer.get("/api/conversations/" + general).status()).isEqualTo(200);
        // 负责人不能在默认频道里移自己
        assertThat(t.leader().delete(membersPath + "/" + t.leaderId()).code()).isEqualTo("cannot_leave");
    }

    @Test
    void deletingAChannelRemovesItForEveryone() throws Exception {
        var t = team();
        var id = createId(t.leader(), t.id(), "要删的", true, List.of(t.memberId()));
        var sent = t.member().post("/api/conversations/" + id + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "就要没了"));
        assertThat(sent.status()).isEqualTo(201);

        assertThat(t.member().delete("/api/conversations/" + id).status()).isEqualTo(403);
        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            assertThat(t.leader().delete("/api/conversations/" + id).status()).isEqualTo(204);
            assertThat(memberSocket.await("conversation.removed").path("conversationId").asString()).isEqualTo(id);
        }
        assertThat(t.member().get("/api/conversations/" + id).status()).isEqualTo(404);
        assertThat(t.leader().get("/api/conversations/" + id + "/messages").status()).isEqualTo(404);

        // 默认频道删不了；私聊不是频道
        var general = "";
        for (var c : t.leader().get("/api/teams/" + t.id() + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                general = c.path("id").asString();
            }
        }
        assertThat(t.leader().delete("/api/conversations/" + general).code()).isEqualTo("cannot_delete_default");
        var dm = t.leader().post("/api/chats", Map.of("userIds", List.of(t.memberId()))).json().path("id").asString();
        assertThat(t.leader().delete("/api/conversations/" + dm).code()).isEqualTo("not_a_channel");
    }

    @Test
    void managerHandsTheChannelToAnotherMember() throws Exception {
        var t = team();
        var id = createId(t.leader(), t.id(), "交接", true, List.of(t.memberId()));
        var path = "/api/conversations/" + id;
        var owner = path + "/owner";

        // 普通成员不能转；不在频道里的人当它不存在；对方得在频道里
        assertThat(t.member().put(owner, Map.of("userId", t.memberId())).status()).isEqualTo(403);
        assertThat(t.other().put(owner, Map.of("userId", t.otherId())).status()).isEqualTo(404);
        assertThat(t.leader().put(owner, Map.of("userId", t.otherId())).code()).isEqualTo("not_channel_member");
        // 转给自己（现在的频道主）什么都不做
        assertThat(t.leader().put(owner, Map.of("userId", t.leaderId())).json().path("createdBy").asString())
            .isEqualTo(t.leaderId());

        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            var res = t.leader().put(owner, Map.of("userId", t.memberId()));
            assertThat(res.status()).as(res.body()).isEqualTo(200);
            assertThat(res.json().path("createdBy").asString()).isEqualTo(t.memberId());
            assertThat(memberSocket.await("conversation.changed").path("data").path("createdBy").asString())
                .isEqualTo(t.memberId());
        }

        // 新频道主能管了，原来的人（还是负责人）变回普通成员
        assertThat(t.member().patch(path, Map.of("name", "我接手了")).status()).isEqualTo(200);
        assertThat(t.member().post(path + "/members", Map.of("userIds", List.of(t.otherId()))).status()).isEqualTo(200);
        assertThat(t.leader().patch(path, Map.of("name", "还想改")).status()).isEqualTo(403);
        assertThat(t.leader().put(owner, Map.of("userId", t.leaderId())).status()).isEqualTo(403);
        assertThat(t.leader().delete(path).status()).isEqualTo(403);

        // 默认频道、标准频道归负责人，没有频道主；聊天不行
        assertThat(t.leader().put("/api/conversations/" + general(t) + "/owner", Map.of("userId", t.memberId())).code())
            .isEqualTo("standard_channel");
        var standard = createId(t.leader(), t.id(), "全员", false, List.of());
        assertThat(t.leader().put("/api/conversations/" + standard + "/owner", Map.of("userId", t.memberId())).code())
            .isEqualTo("standard_channel");
        var dm = t.leader().post("/api/chats", Map.of("userIds", List.of(t.memberId()))).json().path("id").asString();
        assertThat(t.leader().put("/api/conversations/" + dm + "/owner", Map.of("userId", t.memberId())).code())
            .isEqualTo("not_a_channel");
    }
}
