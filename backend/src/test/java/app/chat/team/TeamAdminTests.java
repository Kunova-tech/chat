package app.chat.team;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** 团队由公司管理员管：建、改名、删、加人、移人、设负责人；管理员不在团队里就看不到频道。 */
class TeamAdminTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Value("${chat.files.root}")
    Path filesRoot;

    private static String defaultChannel(ApiClient client, String teamId) {
        for (var c : client.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    private static JsonNode send(ApiClient client, String conversationId, String text) {
        var res = client.post("/api/conversations/" + conversationId + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", text));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static String uploadAndSend(ApiClient client, String conversationId, String name) {
        var up = client.upload("/api/conversations/" + conversationId + "/attachments", name, "text/plain",
            ("file " + name).getBytes(StandardCharsets.UTF_8));
        assertThat(up.status()).as(up.body()).isEqualTo(201);
        var id = up.json().path("id").asString();
        var res = client.post("/api/conversations/" + conversationId + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "with file", "attachmentIds", List.of(id)));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return id;
    }

    private Path fileOf(String attachmentId) {
        var key = jdbc.sql("SELECT object_key FROM attachments WHERE id = :id").param("id", UUID.fromString(attachmentId))
            .query(String.class).single();
        return filesRoot.toAbsolutePath().resolve(key);
    }

    @Test
    void onlyAdminCreatesTeams() {
        var user = employee("Plain");
        var member = employee("Member");
        assertThat(user.post("/api/teams", Map.of("name", "Nope")).status()).isEqualTo(403);

        var admin = companyAdmin();
        var design = "Design " + UUID.randomUUID();
        var created = admin.post("/api/teams", Map.of("name", "  " + design + "  ", "memberIds", List.of(idOf(member))));
        assertThat(created.status()).isEqualTo(201);
        var teamId = created.json().path("id").asString();
        assertThat(created.json().path("name").asString()).isEqualTo(design);

        // 创建人自动成为负责人；默认频道里只自动放负责人，普通成员由负责人在频道里拉
        var mine = admin.get("/api/teams").json();
        assertThat(mine.size()).isEqualTo(1);
        assertThat(mine.get(0).path("role").asString()).isEqualTo("admin");
        assertThat(mine.get(0).path("memberCount").asInt()).isEqualTo(2);
        var channel = defaultChannel(admin, teamId);
        var channelMembers = admin.get("/api/conversations/" + channel).json().path("memberIds").valueStream()
            .map(JsonNode::asString).toList();
        assertThat(channelMembers).containsExactly(idOf(admin));
        assertThat(member.get("/api/teams/" + teamId + "/conversations").json().findValuesAsString("id")).doesNotContain(channel);
    }

    @Test
    void creatorIsLeaderOnceEvenWhenListedAgainAndCanLeaveLater() {
        var admin = companyAdmin();
        var other = employee("Other");
        var asLeader = admin.post("/api/teams", Map.of("name", "Dup Leader " + UUID.randomUUID(),
            "leaderIds", List.of(idOf(admin), idOf(other)))).json().path("id").asString();
        var asMember = admin.post("/api/teams", Map.of("name", "Dup Member " + UUID.randomUUID(),
            "memberIds", List.of(idOf(admin), idOf(other)))).json().path("id").asString();
        for (var teamId : List.of(asLeader, asMember)) {
            var members = admin.get("/api/teams/" + teamId + "/members").json();
            assertThat(members.size()).isEqualTo(2);
            var role = members.valueStream().filter(m -> m.path("userId").asString().equals(idOf(admin)))
                .findFirst().orElseThrow().path("role").asString();
            assertThat(role).isEqualTo("admin");
        }
        // 不想留可以把自己移出，移出后团队还在，管理员仍然能管
        assertThat(admin.delete("/api/teams/" + asLeader + "/members/" + idOf(admin)).status()).isEqualTo(204);
        assertThat(admin.get("/api/admin/teams").json().valueStream()
            .anyMatch(t -> t.path("id").asString().equals(asLeader))).isTrue();
        assertThat(admin.get("/api/teams").json().valueStream()
            .noneMatch(t -> t.path("id").asString().equals(asLeader))).isTrue();
    }

    @Test
    void teamNamesAreUniqueIgnoringCaseAndSpaces() {
        var admin = companyAdmin();
        var base = "Unique " + UUID.randomUUID();
        var first = admin.post("/api/teams", Map.of("name", base));
        assertThat(first.status()).isEqualTo(201);
        var teamId = first.json().path("id").asString();

        var dup = admin.post("/api/teams", Map.of("name", "  " + base.toUpperCase() + " "));
        assertThat(dup.status()).isEqualTo(409);
        assertThat(dup.code()).isEqualTo("team_name_taken");

        var other = admin.post("/api/teams", Map.of("name", base + " 2")).json().path("id").asString();
        var clash = admin.patch("/api/teams/" + other, Map.of("name", base.toLowerCase()));
        assertThat(clash.status()).isEqualTo(409);
        assertThat(clash.code()).isEqualTo("team_name_taken");

        // 改成自己的名字、只改大小写都可以
        assertThat(admin.patch("/api/teams/" + teamId, Map.of("name", base)).status()).isEqualTo(200);
        var recased = admin.patch("/api/teams/" + teamId, Map.of("name", base.toUpperCase()));
        assertThat(recased.status()).isEqualTo(200);
        assertThat(recased.json().path("name").asString()).isEqualTo(base.toUpperCase());
    }

    @Test
    void leadersAreMembersWithTheAdminRoleAndInactivePeopleAreRejected() {
        var leader = employee("Leader");
        var teamId = createTeam("Led", leader);
        assertThat(leader.get("/api/teams/" + teamId).json().path("role").asString()).isEqualTo("admin");

        var response = companyAdmin().post("/api/teams", Map.of("name", "Bad", "memberIds", List.of(UUID.randomUUID())));
        assertThat(response.status()).isEqualTo(400);
    }

    @Test
    void memberGets403OthersGet404() {
        var member = employee("Member");
        var mine = createTeam("Mine", null, member);
        var theirs = createTeam("Theirs", null, employee("Other"));

        assertThat(member.patch("/api/teams/" + mine, Map.of("name", "Renamed")).status()).isEqualTo(403);
        assertThat(member.delete("/api/teams/" + mine).status()).isEqualTo(403);
        assertThat(member.post("/api/teams/" + mine + "/members",
            Map.of("userIds", List.of(idOf(employee("X"))), "role", "member")).status()).isEqualTo(403);
        assertThat(member.patch("/api/teams/" + theirs, Map.of("name", "Renamed")).status()).isEqualTo(404);
        assertThat(member.delete("/api/teams/" + theirs).status()).isEqualTo(404);
        assertThat(member.patch("/api/teams/" + UUID.randomUUID(), Map.of("name", "Renamed")).status()).isEqualTo(404);
        assertThat(member.get("/api/teams/" + theirs + "/members").status()).isEqualTo(404);
        // 成员照旧能看自己团队的成员
        assertThat(member.get("/api/teams/" + mine + "/members").status()).isEqualTo(200);
        assertThat(member.get("/api/admin/teams").status()).isEqualTo(404);
    }

    @Test
    void adminListsAllTeamsWithLeaders() {
        var leader = employee("Boss Leader");
        var admin = companyAdmin();
        var teamId = admin.post("/api/teams", Map.of("name", "Everything " + UUID.randomUUID(),
            "leaderIds", List.of(idOf(leader)),
            "memberIds", List.of(idOf(employee("A")), idOf(employee("B"))))).json().path("id").asString();

        var list = admin.get("/api/admin/teams");
        assertThat(list.status()).isEqualTo(200);
        var team = list.json().valueStream().filter(t -> t.path("id").asString().equals(teamId)).findFirst().orElseThrow();
        assertThat(team.path("name").asString()).startsWith("Everything");
        assertThat(team.path("memberCount").asInt()).isEqualTo(4);
        // 负责人有两个：Boss Leader 和建团队的管理员
        assertThat(team.path("leaders").size()).isEqualTo(2);
        assertThat(team.path("leaders").valueStream().map(l -> l.path("id").asString()).toList())
            .contains(idOf(leader), idOf(admin));
        assertThat(team.path("leaders").valueStream().map(l -> l.path("displayName").asString()).toList())
            .contains("Boss Leader");
    }

    @Test
    void adminManagesWithoutSeeingChannels() {
        var leader = employee("Leader");
        var teamId = createTeam("Managed", leader);
        var channel = defaultChannel(leader, teamId);
        var attachment = uploadAndSend(leader, channel, "secret.txt");
        var admin = companyAdmin();
        var newcomer = employee("Newcomer");
        var newcomerId = idOf(newcomer);

        assertThat(admin.get("/api/teams/" + teamId + "/members").status()).isEqualTo(200);
        assertThat(admin.post("/api/teams/" + teamId + "/members", Map.of("userIds", List.of(newcomerId), "role", "member"))
            .status()).isEqualTo(200);
        assertThat(admin.patch("/api/teams/" + teamId + "/members/" + newcomerId, Map.of("role", "admin"))
            .json().path("role").asString()).isEqualTo("admin");
        assertThat(admin.patch("/api/teams/" + teamId, Map.of("name", "Managed 2")).json().path("name").asString())
            .isEqualTo("Managed 2");
        assertThat(admin.delete("/api/teams/" + teamId + "/members/" + newcomerId).status()).isEqualTo(204);

        // 看不到频道、建不了频道、打不开频道里的东西
        assertThat(admin.get("/api/teams/" + teamId + "/conversations").status()).isEqualTo(404);
        assertThat(admin.post("/api/teams/" + teamId + "/channels", Map.of("name", "sneaky")).status()).isEqualTo(404);
        assertThat(admin.get("/api/conversations/" + channel + "/messages").status()).isEqualTo(404);
        assertThat(admin.download("/api/files/" + attachment).statusCode()).isEqualTo(404);
    }

    @Test
    void adminWhoIsAlsoAMemberCanCreateChannels() {
        var admin = companyAdmin();
        var teamId = admin.post("/api/teams", Map.of("name", "Joined " + UUID.randomUUID(), "memberIds", List.of(idOf(admin))))
            .json().path("id").asString();

        assertThat(admin.post("/api/teams/" + teamId + "/channels", Map.of("name", "ok")).status()).isEqualTo(201);
    }

    @Test
    void leaderCreatesChannelsMembersCannot() {
        var leader = employee("Leader");
        var member = employee("Member");
        var teamId = createTeam("Channels", leader, member);

        assertThat(leader.post("/api/teams/" + teamId + "/channels", Map.of("name", "ideas")).status()).isEqualTo(201);
        assertThat(member.post("/api/teams/" + teamId + "/channels", Map.of("name", "mine")).status()).isEqualTo(403);
    }

    @Test
    void removedMemberLeavesChannelsKeepsChats() throws Exception {
        var leader = employee("Leader");
        var member = employee("Member");
        var memberId = idOf(member);
        var teamId = createTeam("Leaving", leader, member);
        var general = defaultChannel(member, teamId);
        var privateChannel = leader.post("/api/teams/" + teamId + "/channels",
            Map.of("name", "secret", "isPrivate", true)).json().path("id").asString();
        assertThat(leader.post("/api/conversations/" + privateChannel + "/members", Map.of("userIds", List.of(memberId)))
            .status()).isEqualTo(200);
        var dm = member.post("/api/chats", Map.of("userIds", List.of(idOf(leader)))).json().path("id").asString();
        var group = member.post("/api/chats", Map.of("userIds", List.of(idOf(leader), idOf(employee("Third")))))
            .json().path("id").asString();
        send(leader, general, "channel message stays");

        var admin = companyAdmin();
        try (var socket = StompTestClient.connect(port, member)) {
            assertThat(admin.delete("/api/teams/" + teamId + "/members/" + memberId).status()).isEqualTo(204);
            var removed = List.<String>of(
                socket.await("conversation.removed").path("conversationId").asString(),
                socket.await("conversation.removed").path("conversationId").asString());
            assertThat(removed).containsExactlyInAnyOrder(general, privateChannel);
        }

        assertThat(member.get("/api/teams").json().size()).isZero();
        assertThat(member.get("/api/conversations/" + general + "/messages").status()).isEqualTo(404);
        assertThat(member.get("/api/conversations/" + privateChannel + "/messages").status()).isEqualTo(404);
        var chatIds = member.get("/api/chats").json().valueStream().map(c -> c.path("id").asString()).toList();
        assertThat(chatIds).contains(dm, group);
        assertThat(member.get("/api/conversations/" + dm + "/messages").status()).isEqualTo(200);
        // 他在频道里发过的消息留着（团队没删）
        var messages = leader.get("/api/conversations/" + general + "/messages").json();
        assertThat(messages.toString()).contains("channel message stays");
    }

    @Test
    void deletingTeamKeepsChats() throws Exception {
        var leader = employee("Leader");
        var member = employee("Member");
        var teamId = createTeam("Doomed", leader, member);
        var general = defaultChannel(member, teamId);
        var channelFile = uploadAndSend(member, general, "channel.txt");
        var dm = member.post("/api/chats", Map.of("userIds", List.of(idOf(leader)))).json().path("id").asString();
        var chatFile = uploadAndSend(member, dm, "chat.txt");
        assertThat(Files.exists(fileOf(channelFile))).isTrue();
        assertThat(Files.exists(fileOf(chatFile))).isTrue();
        var channelPath = fileOf(channelFile);
        var chatPath = fileOf(chatFile);

        var admin = companyAdmin();
        try (var socket = StompTestClient.connect(port, member)) {
            assertThat(admin.delete("/api/teams/" + teamId).status()).isEqualTo(204);
            assertThat(socket.await("conversation.removed").path("conversationId").asString()).isEqualTo(general);
            var gone = socket.await("team.removed");
            assertThat(gone).isNotNull();
            assertThat(gone.path("data").path("teamId").asString()).isEqualTo(teamId);
        }

        assertThat(member.get("/api/teams").json().size()).isZero();
        assertThat(member.get("/api/conversations/" + general + "/messages").status()).isEqualTo(404);
        assertThat(member.download("/api/files/" + channelFile).statusCode()).isEqualTo(404);
        assertThat(Files.exists(channelPath)).isFalse();
        // 私聊和私聊里的文件都在
        assertThat(member.get("/api/conversations/" + dm + "/messages").status()).isEqualTo(200);
        assertThat(member.download("/api/files/" + chatFile).statusCode()).isEqualTo(200);
        assertThat(Files.exists(chatPath)).isTrue();
        assertThat(admin.delete("/api/teams/" + teamId).status()).isEqualTo(404);
    }

    @Test
    void teamMayHaveNoLeaderOrMembers() {
        var leader = employee("Leader");
        var admin = companyAdmin();
        var teamId = admin.post("/api/teams", Map.of("name", "Hollow " + UUID.randomUUID(),
            "leaderIds", List.of(idOf(leader)))).json().path("id").asString();
        var leaderId = idOf(leader);

        assertThat(admin.patch("/api/teams/" + teamId + "/members/" + leaderId, Map.of("role", "member")).status())
            .isEqualTo(200);
        assertThat(admin.delete("/api/teams/" + teamId + "/members/" + leaderId).status()).isEqualTo(204);
        // 建团队的管理员也是负责人，一起移出去，团队就空了
        assertThat(admin.delete("/api/teams/" + teamId + "/members/" + idOf(admin)).status()).isEqualTo(204);

        assertThat(admin.get("/api/admin/teams").json().valueStream()
            .anyMatch(t -> t.path("id").asString().equals(teamId) && t.path("memberCount").asInt() == 0)).isTrue();
        assertThat(admin.get("/api/teams/" + teamId + "/members").json().size()).isZero();
    }

    @Test
    void membersCannotLeaveByThemselves() {
        var member = employee("Member");
        var teamId = createTeam("Stuck", null, member);

        assertThat(member.delete("/api/teams/" + teamId + "/members/" + idOf(member)).status()).isEqualTo(403);
        assertThat(member.get("/api/teams/" + teamId).status()).isEqualTo(200);
    }

private List<String> teamActions(String teamId) {
        return jdbc.sql("SELECT action || ':' || actor_id || ':' || coalesce(target_user_id::text, '-') "
                + "FROM admin_actions WHERE team_id = :id ORDER BY id")
            .param("id", UUID.fromString(teamId)).query(String.class).list();
    }

    @Test
    void teamActionsAreRecordedInTheAdminLog() {
        var admin = companyAdmin();
        var adminId = idOf(admin);
        var first = employee("First");
        var second = employee("Second");
        var firstId = idOf(first);
        var secondId = idOf(second);

        var teamId = admin.post("/api/teams", Map.of("name", "Audited " + UUID.randomUUID())).json().path("id").asString();
        assertThat(teamActions(teamId)).containsExactly("team_create:" + adminId + ":-",
            "team_add_member:" + adminId + ":" + adminId);

        admin.patch("/api/teams/" + teamId, Map.of("name", "Audited 2"));
        admin.post("/api/teams/" + teamId + "/members", Map.of("userIds", List.of(firstId, secondId), "role", "member"));
        // 已经在里面的再加一次不记
        admin.post("/api/teams/" + teamId + "/members", Map.of("userIds", List.of(firstId), "role", "member"));
        admin.patch("/api/teams/" + teamId + "/members/" + firstId, Map.of("role", "admin"));
        admin.delete("/api/teams/" + teamId + "/members/" + secondId);
        // 失败的操作（成员改名 403）不记
        assertThat(first.patch("/api/teams/" + teamId, Map.of("name", "Hacked")).status()).isEqualTo(403);

        assertThat(teamActions(teamId)).containsExactly(
            "team_create:" + adminId + ":-",
            "team_add_member:" + adminId + ":" + adminId,
            "team_rename:" + adminId + ":-",
            "team_add_member:" + adminId + ":" + firstId,
            "team_add_member:" + adminId + ":" + secondId,
            "team_change_role:" + adminId + ":" + firstId,
            "team_remove_member:" + adminId + ":" + secondId);

        assertThat(admin.delete("/api/teams/" + teamId).status()).isEqualTo(204);
        assertThat(teamActions(teamId)).hasSize(8).last().isEqualTo("team_delete:" + adminId + ":-");
        // 记录只有人和团队，没有消息内容的列
        assertThat(jdbc.sql("SELECT count(*) FROM information_schema.columns WHERE table_name = 'admin_actions' "
            + "AND column_name IN ('body', 'content', 'text')").query(Long.class).single()).isZero();
    }

    @Test
    void addedRenamedAndPromotedMembersGetTeamUpdated() throws Exception {
        var member = employee("Online");
        var memberId = idOf(member);
        var admin = companyAdmin();
        var teamId = admin.post("/api/teams", Map.of("name", "Live " + UUID.randomUUID())).json().path("id").asString();

        try (var socket = StompTestClient.connect(port, member)) {
            admin.post("/api/teams/" + teamId + "/members", Map.of("userIds", List.of(memberId), "role", "member"));
            var added = socket.await("team.updated");
            assertThat(added).isNotNull();
            assertThat(added.path("data").path("teamId").asString()).isEqualTo(teamId);

            admin.patch("/api/teams/" + teamId, Map.of("name", "Live 2"));
            assertThat(socket.await("team.updated")).isNotNull();

            admin.patch("/api/teams/" + teamId + "/members/" + memberId, Map.of("role", "admin"));
            assertThat(socket.await("team.updated")).isNotNull();
        }
    }

    /** 改角色、移人时团队里别的人和不在团队里的管理员也要刷新；一次加几个人只推一次；角色没变就什么都不做 */
    @Test
    void everyoneWatchingTheTeamIsToldOnce() throws Exception {
        var watcher = employee("Watcher");
        var target = employee("Target");
        var teamId = createTeam("Watched", watcher, target);
        var admin = companyAdmin();
        assertThat(admin.get("/api/teams/" + teamId).status()).isEqualTo(404);
        java.util.function.Predicate<JsonNode> updated = e -> "team.updated".equals(e.path("type").asString())
            && teamId.equals(e.path("data").path("teamId").asString());
        var member = "/api/teams/" + teamId + "/members/" + idOf(target);

        try (var socket = StompTestClient.connect(port, watcher); var adminSocket = StompTestClient.connect(port, admin)) {
            admin.patch(member, Map.of("role", "admin"));
            assertThat(socket.await(updated)).isNotNull();
            assertThat(adminSocket.await(updated)).isNotNull();

            var before = teamActions(teamId);
            var same = admin.patch(member, Map.of("role", "admin"));
            assertThat(same.status()).isEqualTo(200);
            assertThat(same.json().path("role").asString()).isEqualTo("admin");
            assertThat(teamActions(teamId)).isEqualTo(before);
            assertThat(socket.await(updated, 700)).isNull();

            admin.delete(member);
            assertThat(socket.await(updated)).isNotNull();
            assertThat(adminSocket.await(updated)).isNotNull();

            admin.post("/api/teams/" + teamId + "/members", Map.of("role", "member",
                "userIds", List.of(idOf(employee("A")), idOf(employee("B")), idOf(employee("C")))));
            assertThat(socket.await(updated)).isNotNull();
            assertThat(socket.await(updated, 700)).isNull();
        }
    }

    @Test
    void invitesAreGone() {
        var leader = employee("Leader");
        var teamId = createTeam("NoInvites", leader);

        var invite = leader.post("/api/teams/" + teamId + "/invites", Map.of("role", "member", "expiresInHours", 24));
        assertThat(invite.status()).isIn(404, 405);
        assertThat(leader.get("/api/invites/" + "x".repeat(32)).status()).isIn(404, 405);

        var guest = companyAdmin().post("/api/teams/" + teamId + "/members",
            Map.of("userIds", List.of(idOf(employee("G"))), "role", "guest"));
        assertThat(guest.status()).isEqualTo(400);
    }
}
