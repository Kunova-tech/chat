package app.chat.team.internal;

import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import app.chat.shared.security.CurrentUser;
import app.chat.team.Role;
import app.chat.team.internal.TeamDtos.CreateInviteRequest;
import app.chat.team.internal.TeamDtos.Invite;
import app.chat.team.internal.TeamDtos.InvitePreview;
import app.chat.team.internal.TeamDtos.Member;
import app.chat.team.internal.TeamDtos.RoleRequest;
import app.chat.team.internal.TeamDtos.Team;
import app.chat.team.internal.TeamDtos.TeamNameRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
class TeamController {

    private static final String TOKEN = "^[A-Za-z0-9_-]{16,128}$";

    private final TeamService teams;
    private final InviteService invites;
    private final UserDirectory users;

    TeamController(TeamService teams, InviteService invites, UserDirectory users) {
        this.teams = teams;
        this.invites = invites;
        this.users = users;
    }

    @GetMapping("/api/teams")
    List<Team> myTeams(@AuthenticationPrincipal CurrentUser user) {
        return teams.myTeams(user.id());
    }

    @PostMapping("/api/teams")
    @ResponseStatus(HttpStatus.CREATED)
    Team create(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody TeamNameRequest body) {
        var locale = users.find(user.id()).map(UserSummary::locale).orElse("zh-CN");
        return teams.create(user.id(), body.name(), locale);
    }

    @GetMapping("/api/teams/{teamId}")
    Team get(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        return teams.get(teamId, user.id());
    }

    @PatchMapping("/api/teams/{teamId}")
    Team rename(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                @Valid @RequestBody TeamNameRequest body) {
        return teams.rename(teamId, user.id(), body.name());
    }

    @GetMapping("/api/teams/{teamId}/members")
    List<Member> members(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        return teams.members(teamId, user.id());
    }

    @PatchMapping("/api/teams/{teamId}/members/{userId}")
    Member changeRole(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                      @PathVariable UUID userId, @Valid @RequestBody RoleRequest body) {
        return teams.changeRole(teamId, user.id(), userId, Role.parse(body.role()));
    }

    @DeleteMapping("/api/teams/{teamId}/members/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void removeMember(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                      @PathVariable UUID userId) {
        teams.removeMember(teamId, user.id(), userId);
    }

    @GetMapping("/api/teams/{teamId}/invites")
    List<Invite> invites(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        return invites.list(teamId, user.id());
    }

    @PostMapping("/api/teams/{teamId}/invites")
    @ResponseStatus(HttpStatus.CREATED)
    Invite createInvite(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                        @Valid @RequestBody CreateInviteRequest body) {
        return invites.create(teamId, user.id(), Role.parse(body.role()), body.expiresInHours(), body.maxUses());
    }

    @DeleteMapping("/api/teams/{teamId}/invites/{inviteId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void revokeInvite(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                      @PathVariable UUID inviteId) {
        invites.revoke(teamId, user.id(), inviteId);
    }

    @GetMapping("/api/invites/{token}")
    InvitePreview preview(@AuthenticationPrincipal CurrentUser user, @PathVariable @Pattern(regexp = TOKEN) String token) {
        return invites.preview(token, user == null ? null : user.id());
    }

    @PostMapping("/api/invites/{token}/accept")
    Team accept(@AuthenticationPrincipal CurrentUser user, @PathVariable @Pattern(regexp = TOKEN) String token) {
        return invites.accept(token, user.id());
    }
}
