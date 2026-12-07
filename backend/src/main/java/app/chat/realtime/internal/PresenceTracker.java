package app.chat.realtime.internal;

import app.chat.identity.UserDirectory;
import app.chat.realtime.EventPusher;
import app.chat.realtime.Presence;
import app.chat.realtime.RealtimeEvent;
import java.security.Principal;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.UnaryOperator;
import java.util.stream.Collectors;
import org.springframework.context.event.EventListener;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.messaging.SessionConnectedEvent;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

/**
 * 记录每个用户有哪些 WebSocket 连接，每个连接是不是「离开」（页面说没人在用）。
 * 一个人的状态：有一个连接在用就是 online，连接全都离开是 away，一个连接都没有是 offline。
 * 状态变了才推 presence.changed，发给在线的在职同事（不含他自己）。离开也算在线（isOnline 照旧）。
 */
@Component
class PresenceTracker implements Presence {

    enum Status {
        ONLINE, AWAY, OFFLINE;

        String value() {
            return name().toLowerCase();
        }
    }

    record Change(UUID userId, boolean online, String status) {
    }

    /** 用户 → (连接 id → 是否离开)。里面的表不改，每次换一张新的，读的时候不用加锁。 */
    private final Map<UUID, Map<String, Boolean>> sessions = new ConcurrentHashMap<>();
    private final UserDirectory users;
    private final EventPusher pusher;

    PresenceTracker(UserDirectory users, EventPusher pusher) {
        this.users = users;
        this.pusher = pusher;
    }

    @EventListener
    void connected(SessionConnectedEvent event) {
        var userId = userId(event.getUser());
        var sessionId = StompHeaderAccessor.wrap(event.getMessage()).getSessionId();
        if (userId == null || sessionId == null) {
            return;
        }
        // 新连接默认在用；页面连上后会再报一次自己的状态
        update(userId, current -> with(current, sessionId, false));
    }

    @EventListener
    void disconnected(SessionDisconnectEvent event) {
        var userId = userId(event.getUser());
        var sessionId = event.getSessionId();
        if (userId == null || sessionId == null) {
            return;
        }
        update(userId, current -> {
            if (!current.containsKey(sessionId)) {
                return current;
            }
            var next = new HashMap<>(current);
            next.remove(sessionId);
            return Map.copyOf(next);
        });
    }

    /** 某个连接报告「有没有人在用」。不认识的连接（已经断开的）不管，免得留下断不掉的幽灵连接。 */
    void report(Principal principal, String sessionId, boolean away) {
        var userId = userId(principal);
        if (userId == null || sessionId == null) {
            return;
        }
        update(userId, current -> current.containsKey(sessionId) ? with(current, sessionId, away) : current);
    }

    @Override
    public boolean isOnline(UUID userId) {
        return sessions.containsKey(userId);
    }

    @Override
    public Set<UUID> onlineAmong(Collection<UUID> userIds) {
        return userIds.stream().filter(sessions::containsKey).collect(Collectors.toSet());
    }

    /** 这些人里不是 offline 的，各自是 online 还是 away。 */
    Map<UUID, String> statusAmong(Collection<UUID> userIds) {
        var result = new LinkedHashMap<UUID, String>();
        for (var id : userIds) {
            var status = statusOf(sessions.get(id));
            if (status != Status.OFFLINE) {
                result.put(id, status.value());
            }
        }
        return result;
    }

    /**
     * 改一个人的连接表，并在同一把锁里（ConcurrentHashMap.compute 按 key 加锁）比较前后状态，
     * 这样连接、断开、上报在不同线程同时发生时，不会漏推也不会重复推。
     */
    private void update(UUID userId, UnaryOperator<Map<String, Boolean>> change) {
        var before = new Status[1];
        var after = new Status[1];
        sessions.compute(userId, (id, current) -> {
            var old = current == null ? Map.<String, Boolean>of() : current;
            var next = change.apply(old);
            before[0] = statusOf(old);
            after[0] = statusOf(next);
            return next.isEmpty() ? null : next;
        });
        if (before[0] != after[0]) {
            announce(userId, after[0]);
        }
    }

    private static Map<String, Boolean> with(Map<String, Boolean> current, String sessionId, boolean away) {
        if (Boolean.valueOf(away).equals(current.get(sessionId))) {
            return current;
        }
        var next = new HashMap<>(current);
        next.put(sessionId, away);
        return Map.copyOf(next);
    }

    private static Status statusOf(Map<String, Boolean> connections) {
        if (connections == null || connections.isEmpty()) {
            return Status.OFFLINE;
        }
        return connections.containsValue(false) ? Status.ONLINE : Status.AWAY;
    }

    private void announce(UUID userId, Status status) {
        // 只推给在线的同事：不在线的推了也收不到（重连时会重新拉在线列表），人多时白白堵住推送通道
        var colleagues = new HashSet<>(onlineAmong(users.activeUserIds()));
        colleagues.remove(userId);
        var change = new Change(userId, status != Status.OFFLINE, status.value());
        pusher.push(colleagues, RealtimeEvent.of("presence.changed", null, null, change));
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
