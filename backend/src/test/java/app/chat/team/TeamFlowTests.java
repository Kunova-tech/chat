package app.chat.team;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 团队、成员、角色、邀请链接，以及团队之间的数据隔离。 */
class TeamFlowTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    private String createTeam(ApiClient client, String name) {
        var created = client.post("/api/teams", Map.of("name", name));
        assertThat(created.status()).isEqualTo(201);
        return created.json().path("id").asString();
    }

    private String inviteUrl(ApiClient admin, String teamId, String role, Integer maxUses) {
        var body = new HashMap<String, Object>();
        body.put("role", role);
        body.put("expiresInHours", 24);
        body.put("maxUses", maxUses);
        var invite = admin.post("/api/teams/" + teamId + "/invites", body);
        assertThat(invite.status()).isEqualTo(201);
        return invite.json().path("url").asString();
    }

    private static String tokenOf(String url) {
        return url.substring(url.lastIndexOf('/') + 1);
    }

    @Test
    void creatorBecomesAdmin() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");

        var teamId = createTeam(owner, "  Design  ");

        var teams = owner.get("/api/teams").json();
        assertThat(teams.size()).isEqualTo(1);
        assertThat(teams.get(0).path("id").asString()).isEqualTo(teamId);
        assertThat(teams.get(0).path("name").asString()).isEqualTo("Design");
        assertThat(teams.get(0).path("role").asString()).isEqualTo("admin");
        assertThat(teams.get(0).path("memberCount").asInt()).isEqualTo(1);
    }

    @Test
    void outsidersCannotSeeATeam() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var outsider = signedUp(uniqueEmail("outsider"), "Outsider");
        var teamId = createTeam(owner, "Private");

        assertThat(outsider.get("/api/teams/" + teamId).status()).isEqualTo(404);
        assertThat(outsider.get("/api/teams/" + teamId + "/members").code()).isEqualTo("team_not_found");
        assertThat(outsider.post("/api/teams/" + teamId + "/invites",
            Map.of("role", "member", "expiresInHours", 24)).status()).isEqualTo(404);
        assertThat(outsider.get("/api/teams").json().size()).isZero();
    }

    @Test
    void inviteLinkLetsSomeoneJoin() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Studio");
        var url = inviteUrl(owner, teamId, "member", null);
        var token = tokenOf(url);
        assertThat(url).startsWith("http://localhost:5173/invite/");
        assertThat(token).matches("[A-Za-z0-9_-]{16,128}");

        var newcomer = signedUp(uniqueEmail("newcomer"), "Newcomer");
        var preview = newcomer.get("/api/invites/" + token);
        assertThat(preview.status()).isEqualTo(200);
        assertThat(preview.json().path("teamName").asString()).isEqualTo("Studio");
        assertThat(preview.json().path("inviterName").asString()).isEqualTo("Owner");
        assertThat(preview.json().path("alreadyMember").asBoolean()).isFalse();
        // 用已经在团队里的账号打开，页面要能告诉他「你已经在里面了」
        assertThat(owner.get("/api/invites/" + token).json().path("alreadyMember").asBoolean()).isTrue();

        var joined = newcomer.post("/api/invites/" + token + "/accept", null);
        assertThat(joined.status()).isEqualTo(200);
        assertThat(joined.json().path("role").asString()).isEqualTo("member");
        assertThat(joined.json().path("memberCount").asInt()).isEqualTo(2);

        // 再点一次不重复加入，也不占次数
        assertThat(newcomer.post("/api/invites/" + token + "/accept", null).status()).isEqualTo(200);
        var invites = owner.get("/api/teams/" + teamId + "/invites").json();
        assertThat(invites.get(0).path("usedCount").asInt()).isEqualTo(1);
        assertThat(invites.get(0).path("status").asString()).isEqualTo("active");
        assertThat(invites.get(0).has("url") && !invites.get(0).path("url").isNull()).isFalse();
    }

    @Test
    void onlyTheTokenHashIsStored() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Hashes");
        var token = tokenOf(inviteUrl(owner, teamId, "member", null));

        var plain = jdbc.sql("SELECT count(*) FROM invites WHERE token_hash = :t").param("t", token)
            .query(Long.class).single();
        assertThat(plain).isZero();
    }

    @Test
    void inviteStopsWorkingWhenUsedUpRevokedOrExpired() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Limits");

        var single = tokenOf(inviteUrl(owner, teamId, "member", 1));
        assertThat(signedUp(uniqueEmail("first"), "First").post("/api/invites/" + single + "/accept", null).status())
            .isEqualTo(200);
        var second = signedUp(uniqueEmail("second"), "Second");
        var usedUp = second.post("/api/invites/" + single + "/accept", null);
        assertThat(usedUp.status()).isEqualTo(410);
        assertThat(usedUp.code()).isEqualTo("invite_invalid");

        var revocable = owner.post("/api/teams/" + teamId + "/invites", Map.of("role", "member", "expiresInHours", 24));
        var revokedToken = tokenOf(revocable.json().path("url").asString());
        var inviteId = revocable.json().path("id").asString();
        assertThat(owner.delete("/api/teams/" + teamId + "/invites/" + inviteId).status()).isEqualTo(204);
        assertThat(second.get("/api/invites/" + revokedToken).status()).isEqualTo(410);
        assertThat(second.post("/api/invites/" + revokedToken + "/accept", null).status()).isEqualTo(410);

        var expiring = tokenOf(inviteUrl(owner, teamId, "member", null));
        jdbc.sql("UPDATE invites SET expires_at = now() - interval '1 minute' WHERE team_id = :t AND revoked_at IS NULL AND max_uses IS NULL")
            .param("t", java.util.UUID.fromString(teamId)).update();
        assertThat(second.post("/api/invites/" + expiring + "/accept", null).status()).isEqualTo(410);

        var statuses = owner.get("/api/teams/" + teamId + "/invites").json().valueStream()
            .map(i -> i.path("status").asString()).toList();
        assertThat(statuses).containsExactlyInAnyOrder("expired", "revoked", "used_up");
    }

    @Test
    void guestInviteGivesGuestRole() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Clients");
        var token = tokenOf(inviteUrl(owner, teamId, "guest", null));

        var guest = signedUp(uniqueEmail("guest"), "Guest");
        assertThat(guest.post("/api/invites/" + token + "/accept", null).json().path("role").asString())
            .isEqualTo("guest");
    }

    @Test
    void invitesCannotGrantAdmin() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "NoAdmins");

        var response = owner.post("/api/teams/" + teamId + "/invites", Map.of("role", "admin", "expiresInHours", 24));
        assertThat(response.status()).isEqualTo(400);
    }

    @Test
    void membersCannotManageAndCannotSeeOthersEmails() {
        var ownerEmail = uniqueEmail("owner");
        var owner = signedUp(ownerEmail, "Owner");
        var teamId = createTeam(owner, "Roles");
        var member = signedUp(uniqueEmail("member"), "Member");
        member.post("/api/invites/" + tokenOf(inviteUrl(owner, teamId, "member", null)) + "/accept", null);

        assertThat(member.post("/api/teams/" + teamId + "/invites", Map.of("role", "member", "expiresInHours", 24))
            .code()).isEqualTo("forbidden");
        assertThat(member.get("/api/teams/" + teamId + "/invites").status()).isEqualTo(403);
        assertThat(member.patch("/api/teams/" + teamId, Map.of("name", "Mine")).status()).isEqualTo(403);

        var seenByMember = member.get("/api/teams/" + teamId + "/members").json();
        var ownerRow = seenByMember.valueStream().filter(m -> m.path("displayName").asString().equals("Owner"))
            .findFirst().orElseThrow();
        assertThat(ownerRow.path("email").isNull()).isTrue();

        var seenByOwner = owner.get("/api/teams/" + teamId + "/members").json();
        assertThat(seenByOwner.valueStream().map(m -> m.path("email").asString())).contains(ownerEmail);
    }

    @Test
    void aTeamAlwaysKeepsOneAdmin() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Admins");
        var ownerId = owner.get("/api/me").json().path("id").asString();

        assertThat(owner.patch("/api/teams/" + teamId + "/members/" + ownerId, Map.of("role", "member")).code())
            .isEqualTo("last_admin");

        var other = signedUp(uniqueEmail("other"), "Other");
        other.post("/api/invites/" + tokenOf(inviteUrl(owner, teamId, "member", null)) + "/accept", null);
        var otherId = other.get("/api/me").json().path("id").asString();

        assertThat(owner.patch("/api/teams/" + teamId + "/members/" + otherId, Map.of("role", "admin"))
            .json().path("role").asString()).isEqualTo("admin");
        assertThat(owner.patch("/api/teams/" + teamId + "/members/" + ownerId, Map.of("role", "member")).status())
            .isEqualTo(200);
        assertThat(owner.get("/api/teams/" + teamId).json().path("role").asString()).isEqualTo("member");
    }

    @Test
    void whenTheOnlyAdminLeavesTheLongestStandingMemberTakesOver() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Handover");
        var ownerId = owner.get("/api/me").json().path("id").asString();
        // 访客最早进来，但接手的是成员里入队最早的
        var guest = signedUp(uniqueEmail("guest"), "Guest");
        guest.post("/api/invites/" + tokenOf(inviteUrl(owner, teamId, "guest", null)) + "/accept", null);
        var memberToken = tokenOf(inviteUrl(owner, teamId, "member", null));
        var first = signedUp(uniqueEmail("first"), "First");
        first.post("/api/invites/" + memberToken + "/accept", null);
        var second = signedUp(uniqueEmail("second"), "Second");
        second.post("/api/invites/" + memberToken + "/accept", null);

        assertThat(owner.delete("/api/teams/" + teamId + "/members/" + ownerId).status()).isEqualTo(204);
        assertThat(owner.get("/api/teams/" + teamId).code()).isEqualTo("team_not_found");
        assertThat(first.get("/api/teams/" + teamId).json().path("role").asString()).isEqualTo("admin");
        assertThat(second.get("/api/teams/" + teamId).json().path("role").asString()).isEqualTo("member");
        assertThat(guest.get("/api/teams/" + teamId).json().path("role").asString()).isEqualTo("guest");
    }

    @Test
    void whenOnlyGuestsAreLeftTheLongestStandingGuestTakesOver() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Guests");
        var ownerId = owner.get("/api/me").json().path("id").asString();
        var guest = signedUp(uniqueEmail("guest"), "Guest");
        guest.post("/api/invites/" + tokenOf(inviteUrl(owner, teamId, "guest", null)) + "/accept", null);

        assertThat(owner.delete("/api/teams/" + teamId + "/members/" + ownerId).status()).isEqualTo(204);
        assertThat(guest.get("/api/teams/" + teamId).json().path("role").asString()).isEqualTo("admin");
    }

    @Test
    void theOnlyMemberLeavingDeletesTheTeam() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Solo");
        var ownerId = owner.get("/api/me").json().path("id").asString();
        var token = tokenOf(inviteUrl(owner, teamId, "member", null));

        assertThat(owner.delete("/api/teams/" + teamId + "/members/" + ownerId).status()).isEqualTo(204);
        assertThat(owner.get("/api/teams").json().size()).isZero();
        assertThat(owner.get("/api/teams/" + teamId).code()).isEqualTo("team_not_found");
        // 团队的邀请链接也跟着没了
        assertThat(signedUp(uniqueEmail("late"), "Late").get("/api/invites/" + token).status()).isEqualTo(404);
    }

    @Test
    void adminRemovesAMemberAndMembersCanLeave() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Leaving");
        var token = tokenOf(inviteUrl(owner, teamId, "member", null));
        var stays = signedUp(uniqueEmail("removed"), "Removed");
        var leaves = signedUp(uniqueEmail("leaver"), "Leaver");
        stays.post("/api/invites/" + token + "/accept", null);
        leaves.post("/api/invites/" + token + "/accept", null);
        var removedId = stays.get("/api/me").json().path("id").asString();
        var leaverId = leaves.get("/api/me").json().path("id").asString();

        assertThat(leaves.delete("/api/teams/" + teamId + "/members/" + removedId).status()).isEqualTo(403);
        assertThat(owner.delete("/api/teams/" + teamId + "/members/" + removedId).status()).isEqualTo(204);
        assertThat(leaves.delete("/api/teams/" + teamId + "/members/" + leaverId).status()).isEqualTo(204);

        assertThat(stays.get("/api/teams/" + teamId).status()).isEqualTo(404);
        assertThat(leaves.get("/api/teams/" + teamId).status()).isEqualTo(404);
        assertThat(owner.get("/api/teams/" + teamId).json().path("memberCount").asInt()).isEqualTo(1);
    }

    @Test
    void malformedInviteTokenIsRejected() {
        assertThat(signedUp(uniqueEmail("short"), "Short").get("/api/invites/short").status()).isEqualTo(400);
    }

    @Test
    void teamBelongsToCreatorsCompany() {
        var code = "acme-" + UUID.randomUUID().toString().substring(0, 8);
        var creator = employee(code, "Creator");
        var teamId = createTeam(creator, "Acme Team");

        var teamCompany = jdbc.sql("SELECT company_id FROM teams WHERE id = :t").param("t", UUID.fromString(teamId))
            .query(UUID.class).single();
        assertThat(teamCompany).isEqualTo(accounts.company(code));
    }

    @Test
    void otherCompanyCannotPreviewOrAccept() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var teamId = createTeam(owner, "Secret Team Name");
        var token = tokenOf(inviteUrl(owner, teamId, "member", null));
        var outsider = employee("acme-" + UUID.randomUUID().toString().substring(0, 8), "Outsider");

        var preview = outsider.get("/api/invites/" + token);
        assertThat(preview.status()).isEqualTo(404);
        assertThat(preview.code()).isEqualTo("invite_not_found");
        assertThat(preview.body()).doesNotContain("Secret Team Name").doesNotContain("Owner");
        var accept = outsider.post("/api/invites/" + token + "/accept", null);
        assertThat(accept.status()).isEqualTo(404);
        assertThat(accept.code()).isEqualTo("invite_not_found");
        assertThat(accept.body()).doesNotContain("Secret Team Name");

        assertThat(owner.get("/api/teams/" + teamId).json().path("memberCount").asInt()).isEqualTo(1);
        // 链接不存在的话，同样是 404，看不出链接是否存在
        var unknown = outsider.get("/api/invites/" + "x".repeat(32));
        assertThat(unknown.status()).isEqualTo(404);
        assertThat(unknown.code()).isEqualTo("invite_not_found");
    }

    @Test
    void anonymousPreviewNeedsLogin() {
        var owner = signedUp(uniqueEmail("owner"), "Owner");
        var token = tokenOf(inviteUrl(owner, createTeam(owner, "Login First"), "member", null));

        assertThat(client().get("/api/invites/" + token).status()).isEqualTo(401);
    }
}
