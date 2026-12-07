package app.chat.realtime.internal;

import app.chat.identity.UserDirectory;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class PresenceController {

    private final PresenceTracker tracker;
    private final UserDirectory users;

    PresenceController(PresenceTracker tracker, UserDirectory users) {
        this.tracker = tracker;
        this.users = users;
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
