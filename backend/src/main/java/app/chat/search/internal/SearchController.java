package app.chat.search.internal;

import app.chat.search.internal.SearchRepository.Hit;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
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

    SearchController(SearchRepository search) {
        this.search = search;
    }

    /**
     * 在我所在的所有会话（频道、私聊、小群）里搜消息正文和附件文件名，最新的在前。
     * 翻页：把上一页最后一条的 id 传给 before、时间传给 beforeAt（那条消息这时被删掉了也能接着翻）。
     * 只给 before 的（旧页面）按 id 查时间，查不到就 410，不当成「没有更多了」。conversationId 只在某个会话里搜。
     */
    @GetMapping("/api/search")
    SearchPage search(@AuthenticationPrincipal CurrentUser user,
                      @RequestParam String q, @RequestParam(required = false) UUID conversationId,
                      @RequestParam(required = false) UUID before,
                      @RequestParam(required = false) Instant beforeAt, @RequestParam(required = false) Integer limit) {
        var query = q.strip();
        if (query.isEmpty() || query.length() > MAX_QUERY) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "Search for 1 to 100 characters");
        }
        int size = limit == null ? DEFAULT_LIMIT : Math.clamp(limit, 1, MAX_LIMIT);
        var from = before == null || beforeAt != null ? beforeAt : search.sentAt(before).orElseThrow(() ->
            new ApiException(HttpStatus.GONE, "search_cursor_gone", "That message is gone, search again"));
        var rows = search.search(user.id(), query, conversationId, before, from, size + 1);
        boolean hasMore = rows.size() > size;
        return new SearchPage(rows.subList(0, Math.min(size, rows.size())), hasMore);
    }
}
