package app.chat.realtime.internal;

import app.chat.identity.Department;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.identity.UserSummary;
import app.chat.realtime.EventPusher;
import app.chat.realtime.Presence;
import app.chat.realtime.RealtimeEvent;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * 改名字、换头像、改资料卡（部门、电话）通知同公司的在职同事（别的公司的人收不到，ADR-0025）；改名字、语言、深浅色、聊天背景、头像、资料卡都通知自己的其他设备。
 * 事务提交后才推。
 */
@Component
class ProfilePusher {

    /** department 是主部门，departments 是所有部门。avatarUrl 没有照片时为 null（照片删了，页面退回名字缩写）。资料卡两项没填时为 null；停用的人不带电话。 */
    record UserUpdated(UUID userId, String displayName, String avatarUrl, Department department,
                       List<Department> departments, String phone) {
    }

    record MeUpdated(String displayName, String locale, String theme, String avatarUrl, Department department,
                     List<Department> departments, String phone, String wallpaper, String wallpaperUrl) {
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
        var details = users.find(event.userId());
        pusher.push(List.of(event.userId()), RealtimeEvent.of("me.updated", null, null,
            new MeUpdated(event.displayName(), event.locale(), event.theme(), event.avatarUrl(),
                field(details, UserSummary::department), field(details, UserSummary::departments),
                field(details, UserSummary::phone), event.wallpaper(), event.wallpaperUrl())));
        if (event.nameChanged() || event.avatarChanged() || event.detailsChanged()) {
            // 只推给在线的同事：不在线的推了也收不到，人多时白白堵住推送通道
            var active = users.colleagueIds(event.userId());
            var colleagues = new HashSet<>(presence.onlineAmong(active));
            colleagues.remove(event.userId());
            var phone = active.contains(event.userId()) ? field(details, UserSummary::phone) : null;
            pusher.push(colleagues, RealtimeEvent.of("user.updated", null, null,
                new UserUpdated(event.userId(), event.displayName(), event.avatarUrl(),
                    field(details, UserSummary::department), field(details, UserSummary::departments), phone)));
        }
    }

    private static <T> T field(Optional<UserSummary> user, java.util.function.Function<UserSummary, T> get) {
        return user.map(get).orElse(null);
    }
}
