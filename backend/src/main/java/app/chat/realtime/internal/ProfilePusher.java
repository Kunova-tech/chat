package app.chat.realtime.internal;

import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.team.TeamMembership;
import java.util.List;
import java.util.UUID;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/** 改名字通知同事；改名字、语言、深浅色都通知自己的其他设备。事务提交后才推。 */
@Component
class ProfilePusher {

    record UserUpdated(UUID userId, String displayName) {
    }

    record MeUpdated(String displayName, String locale, String theme) {
    }

    private final TeamMembership teams;
    private final EventPusher pusher;

    ProfilePusher(TeamMembership teams, EventPusher pusher) {
        this.teams = teams;
        this.pusher = pusher;
    }

    @EventListener
    void on(ProfileChanged event) {
        pusher.push(List.of(event.userId()), RealtimeEvent.of("me.updated", null, null,
            new MeUpdated(event.displayName(), event.locale(), event.theme())));
        if (event.nameChanged()) {
            pusher.push(teams.teammatesOf(event.userId()), RealtimeEvent.of("user.updated", null, null,
                new UserUpdated(event.userId(), event.displayName())));
        }
    }
}
