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
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
class TeamController {

    record Icon(String iconUrl) {
    }

    private final TeamService teams;
    private final TeamIconService icons;

    TeamController(TeamService teams, TeamIconService icons) {
        this.teams = teams;
        this.icons = icons;
    }

    /** 我所在的团队。 */
    @GetMapping("/api/teams")
    List<Team> myTeams(@AuthenticationPrincipal CurrentUser user) {
        return teams.myTeams(user.id());
    }

    /** 我拖着排好的团队顺序（只影响自己）。 */
    @PutMapping("/api/teams/order")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void setOrder(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody TeamDtos.TeamOrderRequest body) {
        teams.setOrder(user.id(), body.ids());
    }

    /** 本公司的所有团队（只有管理员，/api/admin 的门卫先挡）。 */
    @GetMapping("/api/admin/teams")
    List<AdminTeam> allTeams(@AuthenticationPrincipal CurrentUser user) {
        return teams.allTeams(user.id());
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

    /** 换团队图标（logo），只有公司管理员。返回新地址。 */
    @PutMapping(path = "/api/teams/{teamId}/icon", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Icon uploadIcon(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                    @RequestParam("file") MultipartFile file) {
        return new Icon(icons.upload(teamId, user.id(), file));
    }

    @DeleteMapping("/api/teams/{teamId}/icon")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteIcon(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        icons.delete(teamId, user.id());
    }

    /** 团队图标：团队成员和公司管理员能看，地址带版本号，长期缓存。 */
    @GetMapping("/api/teams/{teamId}/icon/{version}")
    ResponseEntity<InputStreamResource> icon(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                                             @PathVariable String version) {
        var in = icons.open(teamId, user.id(), version);
        return ResponseEntity.ok()
            .contentType(MediaType.IMAGE_JPEG)
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'")
            .header(HttpHeaders.CACHE_CONTROL, "private, max-age=31536000, immutable")
            .body(new InputStreamResource(in));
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
