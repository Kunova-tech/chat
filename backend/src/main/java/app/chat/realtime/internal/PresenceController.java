package app.chat.realtime.internal;

import app.chat.realtime.Presence;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import app.chat.team.TeamMembership;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
class PresenceController {

    private final Presence presence;
    private final TeamMembership teams;

    PresenceController(Presence presence, TeamMembership teams) {
        this.presence = presence;
        this.teams = teams;
    }

    @GetMapping("/api/teams/{teamId}/presence")
    Set<UUID> online(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        if (teams.roleOf(teamId, user.id()).isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "team_not_found", "Team not found");
        }
        return presence.onlineAmong(teams.memberIds(teamId));
    }
}
