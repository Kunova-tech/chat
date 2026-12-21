package app.chat.conversation.internal;

import app.chat.shared.security.CurrentUser;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 管理后台「团队」页的消息数字（TeamStats）。zone 是浏览器的时区（IANA 名字），按它分天；不认识的按 UTC */
@RestController
class TeamStatsController {

    private final TeamStats stats;

    TeamStatsController(TeamStats stats) {
        this.stats = stats;
    }

    @GetMapping("/api/admin/teams/{teamId}/stats")
    TeamStats.Stats stats(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                          @RequestParam(required = false) String zone) {
        return stats.stats(user.id(), teamId, zone);
    }
}
