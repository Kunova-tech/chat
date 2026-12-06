package app.chat.realtime.internal;

import app.chat.identity.UserDirectory;
import app.chat.realtime.Presence;
import java.util.Set;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class PresenceController {

    private final Presence presence;
    private final UserDirectory users;

    PresenceController(Presence presence, UserDirectory users) {
        this.presence = presence;
        this.users = users;
    }

    /** 全公司现在在线的同事（在职账号里有 WebSocket 连接的）。任何登录的人都能看。 */
    @GetMapping("/api/presence")
    Set<UUID> online() {
        return presence.onlineAmong(users.activeUserIds());
    }
}
