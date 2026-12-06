package app.chat.team.internal;

import app.chat.shared.security.CurrentUser;
import app.chat.team.Role;
import app.chat.team.internal.TeamDtos.AddMembersRequest;
import app.chat.team.internal.TeamDtos.AdminTeam;
import app.chat.team.internal.TeamDtos.CreateTeamRequest;
import app.chat.team.internal.TeamDtos.Member;
import app.chat.team.internal.TeamDtos.RoleRequest;
import app.chat.team.internal.TeamDtos.Team;
import app.chat.team.internal.TeamDtos.TeamNameRequest;
import jakarta.validation.Valid;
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

    private final TeamService teams;

    TeamController(TeamService teams) {
        this.teams = teams;
    }

    /** 我所在的团队。 */
    @GetMapping("/api/teams")
    List<Team> myTeams(@AuthenticationPrincipal CurrentUser user) {
        return teams.myTeams(user.id());
    }

    /** 所有团队（只有管理员，/api/admin 的门卫先挡）。 */
    @GetMapping("/api/admin/teams")
    List<AdminTeam> allTeams() {
        return teams.allTeams();
    }

    @PostMapping("/api/teams")
    @ResponseStatus(HttpStatus.CREATED)
    Team create(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody CreateTeamRequest body) {
        return teams.create(user.id(), body.name(), body.memberIds(), body.leaderIds());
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

    @DeleteMapping("/api/teams/{teamId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        teams.delete(teamId, user.id());
    }

    @GetMapping("/api/teams/{teamId}/members")
    List<Member> members(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        return teams.members(teamId, user.id());
    }

    @PostMapping("/api/teams/{teamId}/members")
    List<Member> addMembers(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                            @Valid @RequestBody AddMembersRequest body) {
        return teams.addMembers(teamId, user.id(), body.userIds(), Role.parse(body.role()));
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
}
