package app.chat.search.internal;

import app.chat.search.internal.SearchRepository.Hit;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import app.chat.team.TeamMembership;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class SearchController {

    static final int DEFAULT_LIMIT = 20;
    static final int MAX_LIMIT = 50;
    static final int MAX_QUERY = 100;

    record SearchPage(List<Hit> results, boolean hasMore) {
    }

    private final SearchRepository search;
    private final TeamMembership teams;

    SearchController(SearchRepository search, TeamMembership teams) {
        this.search = search;
        this.teams = teams;
    }

    /**
     * 在团队里搜消息正文和附件文件名，最新的在前。翻页：把上一页最后一条的 id 传给 before。
     * conversationId 只在某个会话里搜。
     */
    @GetMapping("/api/teams/{teamId}/search")
    SearchPage search(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                      @RequestParam String q, @RequestParam(required = false) UUID conversationId,
                      @RequestParam(required = false) UUID before, @RequestParam(required = false) Integer limit) {
        if (teams.roleOf(teamId, user.id()).isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "team_not_found", "Team not found");
        }
        var query = q.strip();
        if (query.isEmpty() || query.length() > MAX_QUERY) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "Search for 1 to 100 characters");
        }
        int size = limit == null ? DEFAULT_LIMIT : Math.clamp(limit, 1, MAX_LIMIT);
        var rows = search.search(teamId, user.id(), query, conversationId, before, size + 1);
        boolean hasMore = rows.size() > size;
        return new SearchPage(rows.subList(0, Math.min(size, rows.size())), hasMore);
    }
}
