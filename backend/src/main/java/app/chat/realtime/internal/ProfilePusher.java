package app.chat.realtime.internal;

import app.chat.identity.UserDirectory;
import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.realtime.EventPusher;
import app.chat.realtime.Presence;
import app.chat.realtime.RealtimeEvent;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/** 改名字、换头像通知全公司的在职同事；改名字、语言、深浅色、头像都通知自己的其他设备。事务提交后才推。 */
@Component
class ProfilePusher {

    /** avatarUrl 没有照片时为 null（照片删了，页面退回名字缩写）。 */
    record UserUpdated(UUID userId, String displayName, String avatarUrl) {
    }

    record MeUpdated(String displayName, String locale, String theme, String avatarUrl) {
    }

    private final UserDirectory users;
    private final EventPusher pusher;
    private final Presence presence;

    ProfilePusher(UserDirectory users, EventPusher pusher, Presence presence) {
        this.users = users;
        this.pusher = pusher;
        this.presence = presence;
    }

    @EventListener
    void on(ProfileChanged event) {
        pusher.push(List.of(event.userId()), RealtimeEvent.of("me.updated", null, null,
            new MeUpdated(event.displayName(), event.locale(), event.theme(), event.avatarUrl())));
        if (event.nameChanged() || event.avatarChanged()) {
            // 只推给在线的同事：不在线的推了也收不到，人多时白白堵住推送通道
            var colleagues = new HashSet<>(presence.onlineAmong(users.activeUserIds()));
            colleagues.remove(event.userId());
            pusher.push(colleagues, RealtimeEvent.of("user.updated", null, null,
                new UserUpdated(event.userId(), event.displayName(), event.avatarUrl())));
        }
    }
}
