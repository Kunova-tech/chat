package app.chat.team;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.IntegrationTest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 团队、成员、角色，以及团队之间的数据隔离。建团队、管成员的权限规则见 TeamAdminTests。 */
class TeamFlowTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Test
    void leaderAndMembersSeeTheirTeam() {
        var leader = signedUp(uniqueEmail("leader"), "Leader");
        var member = signedUp(uniqueEmail("member"), "Member");

        var teamId = createTeam("  Design  ", leader, member);

        var teams = leader.get("/api/teams").json();
        assertThat(teams.size()).isEqualTo(1);
        assertThat(teams.get(0).path("id").asString()).isEqualTo(teamId);
        assertThat(teams.get(0).path("name").asString()).startsWith("Design ").doesNotStartWith(" ");
        assertThat(teams.get(0).path("role").asString()).isEqualTo("admin");
        assertThat(teams.get(0).path("memberCount").asInt()).isEqualTo(3);
        assertThat(member.get("/api/teams").json().get(0).path("role").asString()).isEqualTo("member");
    }

    @Test
    void outsidersCannotSeeATeam() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var outsider = signedUp(uniqueEmail("outsider"), "Outsider");
        var teamId = createTeam("Private", owner);

        assertThat(outsider.get("/api/teams/" + teamId).status()).isEqualTo(404);
        assertThat(outsider.get("/api/teams/" + teamId + "/members").code()).isEqualTo("team_not_found");
        assertThat(outsider.get("/api/teams").json().size()).isZero();
    }

    @Test
    void membersCannotManageAndCannotSeeOthersEmails() {
        var ownerEmail = uniqueEmail("owner");
        var owner = signedUp(ownerEmail, "Owner");
        var member = signedUp(uniqueEmail("member"), "Member");
        var teamId = createTeam("Roles", owner, member);

        // 负责人也不能管团队，只有公司管理员能
        assertThat(owner.patch("/api/teams/" + teamId, Map.of("name", "Mine")).status()).isEqualTo(403);
        assertThat(member.patch("/api/teams/" + teamId, Map.of("name", "Mine")).status()).isEqualTo(403);
        assertThat(member.post("/api/teams/" + teamId + "/members",
            Map.of("userIds", List.of(idOf(owner)), "role", "member")).code()).isEqualTo("forbidden");

        var seenByMember = member.get("/api/teams/" + teamId + "/members").json();
        var ownerRow = seenByMember.valueStream().filter(m -> m.path("displayName").asString().equals("Owner"))
            .findFirst().orElseThrow();
        assertThat(ownerRow.path("email").isNull()).isTrue();

        var seenByOwner = owner.get("/api/teams/" + teamId + "/members").json();
        assertThat(seenByOwner.valueStream().map(m -> m.path("email").asString())).contains(ownerEmail);
    }

    @Test
    void adminChangesRolesFreely() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var other = signedUp(uniqueEmail("other"), "Other");
        var teamId = createTeam("Admins", owner, other);
        var admin = companyAdmin();

        assertThat(admin.patch("/api/teams/" + teamId + "/members/" + idOf(other), Map.of("role", "admin"))
            .json().path("role").asString()).isEqualTo("admin");
        assertThat(admin.patch("/api/teams/" + teamId + "/members/" + idOf(owner), Map.of("role", "member"))
            .status()).isEqualTo(200);
        assertThat(owner.get("/api/teams/" + teamId).json().path("role").asString()).isEqualTo("member");
        assertThat(admin.patch("/api/teams/" + teamId + "/members/" + UUID.randomUUID(), Map.of("role", "member"))
            .code()).isEqualTo("member_not_found");
    }

    @Test
    void adminRemovesAMemberAndMembersCannotLeave() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var stays = signedUp(uniqueEmail("removed"), "Removed");
        var other = signedUp(uniqueEmail("other"), "Other");
        var teamId = createTeam("Leaving", owner, stays, other);
        var admin = companyAdmin();

        assertThat(other.delete("/api/teams/" + teamId + "/members/" + idOf(stays)).status()).isEqualTo(403);
        assertThat(other.delete("/api/teams/" + teamId + "/members/" + idOf(other)).status()).isEqualTo(403);
        assertThat(admin.delete("/api/teams/" + teamId + "/members/" + idOf(stays)).status()).isEqualTo(204);

        assertThat(stays.get("/api/teams/" + teamId).status()).isEqualTo(404);
        assertThat(owner.get("/api/teams/" + teamId).json().path("memberCount").asInt()).isEqualTo(3);
        assertThat(admin.delete("/api/teams/" + teamId + "/members/" + idOf(stays)).code())
            .isEqualTo("member_not_found");
    }

    @Test
    void teamBelongsToTheCompanyOfTheAdminWhoCreatedIt() {
        var teamId = createTeam("Kunzz Team", null);

        var teamCompany = jdbc.sql("SELECT company_id FROM teams WHERE id = :t").param("t", UUID.fromString(teamId))
            .query(UUID.class).single();
        assertThat(teamCompany).isEqualTo(accounts.company("kunzz"));
    }

    @Test
    void eachPersonDragsTheirOwnTeamOrder() {
        var me = signedUp(uniqueEmail("me"), "Me");
        var other = signedUp(uniqueEmail("other"), "Other");
        var a = createTeam("Order A", me, other);
        var b = createTeam("Order B", me, other);
        var c = createTeam("Order C", me);
        var notMine = createTeam("Order X", other);

        // 默认按入队先后
        assertThat(teamIds(me)).containsExactly(a, b, c);

        assertThat(me.put("/api/teams/order", Map.of("ids", List.of(c, a, b))).status()).isEqualTo(204);
        assertThat(teamIds(me)).containsExactly(c, a, b);
        // 只影响自己
        assertThat(teamIds(other)).containsExactly(a, b, notMine);

        // 只排一部分：没写到的排在后面
        assertThat(me.put("/api/teams/order", Map.of("ids", List.of(b))).status()).isEqualTo(204);
        assertThat(teamIds(me)).containsExactly(b, a, c);

        // 别人的团队、重复的 id 不行
        assertThat(me.put("/api/teams/order", Map.of("ids", List.of(a, notMine))).status()).isEqualTo(404);
        assertThat(me.put("/api/teams/order", Map.of("ids", List.of(a, a))).code()).isEqualTo("invalid_team_order");
        assertThat(teamIds(me)).containsExactly(b, a, c);
    }

    private static List<String> teamIds(app.chat.support.ApiClient client) {
        return client.get("/api/teams").json().valueStream().map(t -> t.path("id").asString()).toList();
    }
}
