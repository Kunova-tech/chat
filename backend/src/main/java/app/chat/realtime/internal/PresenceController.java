package app.chat.realtime.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 在线状态。只看得到自己公司的同事（ADR-0025），别的公司的人查不到。 */
@RestController
class PresenceController {

    private final PresenceTracker tracker;
    private final UserDirectory users;
    private final LastSeenRepository lastSeen;

    PresenceController(PresenceTracker tracker, UserDirectory users, LastSeenRepository lastSeen) {
        this.tracker = tracker;
        this.users = users;
        this.lastSeen = lastSeen;
    }

    record LastSeen(Instant lastSeenAt) {
    }

    /** 自己设的状态：auto（有空，按有没有在用自动算）、busy、dnd、brb、away（显示为离开）、offline（显示为离线） */
    record MyPresence(@NotNull String status) {
    }

    /**
     * 某个同事最后在线的时间（最后一个连接断开的时刻），资料卡上显示「最后在线 5 分钟前」。
     * 此刻正在用的就是现在。还没记过（功能上线后没下线过）时 lastSeenAt 为空。只查得到同公司的在职同事，别的一律 404。
     */
    @GetMapping("/api/presence/{userId}/last-seen")
    LastSeen lastSeen(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID userId) {
        if (!users.colleaguesAmong(user.id(), Set.of(userId)).contains(userId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "Not found");
        }
        if (tracker.inUseAmong(Set.of(userId)).contains(userId)) {
            return new LastSeen(Instant.now());
        }
        return new LastSeen(lastSeen.find(userId).orElse(null));
    }

    /** 自己公司的在职同事各自最后在线的时间，群和频道的成员名单一次要一批；没记过的人不出现。 */
    @GetMapping("/api/presence/last-seen")
    Map<UUID, Instant> lastSeenAll(@AuthenticationPrincipal CurrentUser user) {
        var colleagues = users.colleagueIds(user.id());
        var seen = lastSeen.findAll(colleagues);
        var now = Instant.now();
        tracker.inUseAmong(colleagues).forEach(id -> seen.put(id, now));
        return seen;
    }

    /** 自己公司现在在线的同事（在职账号里有 WebSocket 连接的，离开的也算；设了「显示为离线」的不算）。任何登录的人都能看。 */
    @GetMapping("/api/presence")
    Set<UUID> online(@AuthenticationPrincipal CurrentUser user) {
        return tracker.visibleOnlineAmong(users.colleagueIds(user.id()));
    }

    /** 同上，但给出每个人的状态（online、away、busy、dnd、brb）；不在线的人不出现。 */
    @GetMapping("/api/presence/status")
    Map<UUID, String> status(@AuthenticationPrincipal CurrentUser user) {
        return tracker.statusAmong(users.colleagueIds(user.id()));
    }

    @GetMapping("/api/me/presence")
    MyPresence mine(@AuthenticationPrincipal CurrentUser user) {
        var choice = tracker.choiceOf(user.id());
        return new MyPresence(choice == null ? "auto" : choice.value());
    }

    @PutMapping("/api/me/presence")
    MyPresence choose(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody MyPresence body) {
        var choice = PresenceChoices.Choice.parse(body.status());
        if (choice == null && !"auto".equals(body.status())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_status", "Unknown status");
        }
        tracker.choose(user.id(), choice);
        return new MyPresence(choice == null ? "auto" : choice.value());
    }
}
