package app.chat.realtime.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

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

    /**
     * 某个同事最后在线的时间（最后一个连接断开的时刻），资料卡上显示「最后在线 5 分钟前」。
     * 还没记过（功能上线后没下线过）时 lastSeenAt 为空。只查得到在职同事，别的一律 404。
     */
    @GetMapping("/api/presence/{userId}/last-seen")
    LastSeen lastSeen(@PathVariable UUID userId) {
        if (!users.activeAmongColleagues(Set.of(userId)).contains(userId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "Not found");
        }
        return new LastSeen(lastSeen.find(userId).orElse(null));
    }

    /** 全公司现在在线的同事（在职账号里有 WebSocket 连接的，离开的也算）。任何登录的人都能看。 */
    @GetMapping("/api/presence")
    Set<UUID> online() {
        return tracker.onlineAmong(users.activeUserIds());
    }

    /** 同上，但给出每个人是在线（online）还是离开（away）；不在线的人不出现。 */
    @GetMapping("/api/presence/status")
    Map<UUID, String> status() {
        return tracker.statusAmong(users.activeUserIds());
    }
}
