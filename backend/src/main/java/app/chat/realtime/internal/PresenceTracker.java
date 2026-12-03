package app.chat.realtime.internal;

import app.chat.realtime.EventPusher;
import app.chat.realtime.Presence;
import app.chat.realtime.RealtimeEvent;
import app.chat.team.TeamMembership;
import java.security.Principal;
import java.util.Collection;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import org.springframework.context.event.EventListener;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.messaging.SessionConnectedEvent;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

/**
 * 记录每个用户有哪些 WebSocket 连接。第一个连接建立时推「上线」，最后一个断开时推「下线」，
 * 发给和他同在某个团队的人。
 */
@Component
class PresenceTracker implements Presence {

    record Change(UUID userId, boolean online) {
    }

    private final Map<UUID, Set<String>> sessions = new ConcurrentHashMap<>();
    private final TeamMembership teams;
    private final EventPusher pusher;

    PresenceTracker(TeamMembership teams, EventPusher pusher) {
        this.teams = teams;
        this.pusher = pusher;
    }

    @EventListener
    void connected(SessionConnectedEvent event) {
        var userId = userId(event.getUser());
        var sessionId = StompHeaderAccessor.wrap(event.getMessage()).getSessionId();
        if (userId == null || sessionId == null) {
            return;
        }
        boolean first = sessions.compute(userId, (id, set) -> {
            var next = set == null ? ConcurrentHashMap.<String>newKeySet() : set;
            next.add(sessionId);
            return next;
        }).size() == 1;
        if (first) {
            announce(userId, true);
        }
    }

    @EventListener
    void disconnected(SessionDisconnectEvent event) {
        var userId = userId(event.getUser());
        if (userId == null) {
            return;
        }
        var wentOffline = new boolean[1];
        sessions.computeIfPresent(userId, (id, set) -> {
            boolean removed = set.remove(event.getSessionId());
            if (set.isEmpty()) {
                wentOffline[0] = removed;
                return null;
            }
            return set;
        });
        if (wentOffline[0]) {
            announce(userId, false);
        }
    }

    @Override
    public boolean isOnline(UUID userId) {
        return sessions.containsKey(userId);
    }

    @Override
    public Set<UUID> onlineAmong(Collection<UUID> userIds) {
        return userIds.stream().filter(sessions::containsKey).collect(Collectors.toSet());
    }

    private void announce(UUID userId, boolean online) {
        pusher.push(teams.teammatesOf(userId), RealtimeEvent.of("presence.changed", null, null, new Change(userId, online)));
    }

    private static UUID userId(Principal principal) {
        if (principal == null) {
            return null;
        }
        try {
            return UUID.fromString(principal.getName());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
