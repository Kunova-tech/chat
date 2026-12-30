package app.chat.realtime.internal;

import app.chat.identity.UserDirectory;
import app.chat.realtime.EventPusher;
import app.chat.realtime.Presence;
import app.chat.realtime.RealtimeEvent;
import jakarta.annotation.PreDestroy;
import java.security.Principal;
import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.UnaryOperator;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.messaging.Message;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.messaging.SessionConnectedEvent;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

/**
 * 记录每个用户有哪些 WebSocket 连接，每个连接是不是「离开」（页面说没人在用）。
 * 一个人的状态：有一个连接在用就是 online，连接全都离开是 away，一个连接都没有是 offline。
 * 自己设了状态（PresenceChoices：忙碌、请勿打扰、马上回来、显示为离开、显示为离线）时，连着就显示设的那个；一个连接都没有照样是 offline。
 * 状态变了才推 presence.changed，发给在线的在职同事（不含他自己）；推送晚 PUSH_DELAY 发、同一个人的合并成一条。
 * 断开又马上连上的（刷新网页）最后没变也推一次，见 flush。
 * 离开也算在线（isOnline 照旧）。isOnline、onlineAmong、statusAmong 读的都是现在的状态，不等推送。
 * 最后一次在用的时间记进 last_seen（同事看到「最后在线」，离开和离线的人都显示）：变成没人在用时按页面报的「多久没动」往回算（设了忙碌、请勿打扰、马上回来的也一样）；
 * 变成离线、选「显示为离开」「显示为离线」时记那一刻；本来就离开着的人断开不再记（他早就不在用了）。服务器关的时候还在用的人也记一下。
 */
@Component
class PresenceTracker implements Presence {

    enum Status {
        ONLINE, AWAY, BUSY, DND, BRB, OFFLINE;

        String value() {
            return name().toLowerCase();
        }
    }

    record Change(UUID userId, boolean online, String status) {
    }

    /**
     * 状态变了等这么久再推，期间再变就合并成一条：有人（或坏客户端）一秒里来回切很多次，
     * 同事最多每秒收到一条，也不会每次都查一遍全公司的人。
     */
    static final Duration PUSH_DELAY = Duration.ofSeconds(1);

    private static final Logger log = LoggerFactory.getLogger(PresenceTracker.class);

    /**
     * 一个连接的状态：away 是否离开；seq 是页面上报带的序号（没带过是 -1），比它小或相等的上报是晚到的旧消息，丢掉。
     * viewing 是这个连接上正看着的会话（打开着、窗口在前台），没有是 null。
     */
    record Conn(boolean away, long seq, boolean desktop, UUID viewing) {
    }

    /** 用户 → (连接 id → 连接状态)。里面的表不改，每次换一张新的，读的时候不用加锁。 */
    private final Map<UUID, Map<String, Conn>> sessions = new ConcurrentHashMap<>();
    /** 已经约好要推、还没推的人。 */
    private final Set<UUID> pending = ConcurrentHashMap.newKeySet();
    /** 约好要推的人里，有连接断开、状态跟着变过的（见 flush）。 */
    private final Set<UUID> dropped = ConcurrentHashMap.newKeySet();
    /** 每个人上次推出去的状态（没有就是 offline；null 是说不准同事手上是什么，下次一定推）。只在 pushes 线程里读写。 */
    private final Map<UUID, Status> lastPushed = new HashMap<>();
    private final ScheduledExecutorService pushes = Executors.newSingleThreadScheduledExecutor(task -> {
        var thread = new Thread(task, "presence-push");
        thread.setDaemon(true);
        return thread;
    });
    private final UserDirectory users;
    private final EventPusher pusher;
    private final LastSeenRepository lastSeen;
    private final PresenceChoices choices;

    PresenceTracker(UserDirectory users, EventPusher pusher, LastSeenRepository lastSeen, PresenceChoices choices) {
        this.users = users;
        this.pusher = pusher;
        this.lastSeen = lastSeen;
        this.choices = choices;
    }

    /** 自己设的状态（null 是「有空」）。状态变了照样过 PUSH_DELAY 推给同事 */
    void choose(UUID userId, PresenceChoices.Choice choice) {
        // 本来看得到在线、现在选「显示为离线」：在同事看来就是这一刻下线的，照样记最后在线。不记的话资料卡上还是上一次下线的旧时间，
        // 刚才还看到他在线的人一看就知道是隐身。先记再改：同事看到离线时，时间已经是新的
        // 「显示为离开」也一样，时间从选的那一刻算
        var shown = statusOf(userId, sessions.get(userId));
        if (shown != Status.OFFLINE && (choice == PresenceChoices.Choice.OFFLINE
            || choice == PresenceChoices.Choice.AWAY && shown != Status.AWAY)) {
            recordLastSeen(userId, Instant.now());
        }
        choices.set(userId, choice);
        if (pending.add(userId)) {
            schedule(userId, false);
        }
        // 自己别的设备上的菜单也跟着变
        pusher.push(Set.of(userId), RealtimeEvent.of("presence.chosen", null, null,
            Map.of("status", choice == null ? "auto" : choice.value())));
    }

    PresenceChoices.Choice choiceOf(UUID userId) {
        return choices.of(userId).orElse(null);
    }

    @EventListener
    void connected(SessionConnectedEvent event) {
        var userId = userId(event.getUser());
        var sessionId = StompHeaderAccessor.wrap(event.getMessage()).getSessionId();
        if (userId == null || sessionId == null) {
            return;
        }
        // 新连接默认在用；页面连上后会再报一次自己的状态
        var desktop = isDesktop(event);
        update(userId, Duration.ZERO, current -> {
            var next = new HashMap<>(current);
            next.put(sessionId, new Conn(false, -1, desktop, null));
            return Map.copyOf(next);
        });
    }

    /** 桌面版连上来时在 CONNECT 帧里带 chat-client: desktop（Presence.CLIENT_HEADER） */
    static boolean isDesktop(SessionConnectedEvent event) {
        var connect = StompHeaderAccessor.wrap(event.getMessage()).getHeader(SimpMessageHeaderAccessor.CONNECT_MESSAGE_HEADER);
        if (!(connect instanceof Message<?> message)) {
            return false;
        }
        return "desktop".equals(StompHeaderAccessor.wrap(message).getFirstNativeHeader(CLIENT_HEADER));
    }

    @EventListener
    void disconnected(SessionDisconnectEvent event) {
        var userId = userId(event.getUser());
        var sessionId = event.getSessionId();
        if (userId == null || sessionId == null) {
            return;
        }
        update(userId, Duration.ZERO, current -> {
            if (!current.containsKey(sessionId)) {
                return current;
            }
            var next = new HashMap<>(current);
            next.remove(sessionId);
            return Map.copyOf(next);
        });
    }

    /**
     * 某个连接报告「有没有人在用、正看着哪个会话」。不认识的连接（已经断开的）不管，免得留下断不掉的幽灵连接。
     * seq 是页面带的递增序号：同一个连接的帧不保证按顺序处理（没开 Spring 的按序接收，见 WebSocketConfig），
     * 所以靠它丢掉晚到的旧上报。没带 seq 的（旧页面）照收。
     * idle 是离开时已经多久没动了，最后在线时间从那时算（重连后再报一次离开时，也不会变成「刚刚」）。
     */
    void report(Principal principal, String sessionId, boolean away, UUID viewing, Long seq, Duration idle) {
        var userId = userId(principal);
        if (userId == null || sessionId == null) {
            return;
        }
        update(userId, idle, current -> current.containsKey(sessionId) ? with(current, sessionId, away, viewing, seq) : current);
    }

    @Override
    public boolean isOnline(UUID userId) {
        return sessions.containsKey(userId);
    }

    @Override
    public Set<UUID> onlineAmong(Collection<UUID> userIds) {
        return userIds.stream().filter(sessions::containsKey).collect(Collectors.toSet());
    }

    @Override
    public Set<UUID> doNotDisturbAmong(Collection<UUID> userIds) {
        return userIds.stream().filter(id -> choices.of(id).orElse(null) == PresenceChoices.Choice.DND).collect(Collectors.toSet());
    }

    /** 同事看得到在线的人：设了「显示为离线」的不算（isOnline、onlineAmong 照旧按真的连接算，推送要用） */
    Set<UUID> visibleOnlineAmong(Collection<UUID> userIds) {
        return userIds.stream().filter(id -> statusOf(id, sessions.get(id)) != Status.OFFLINE).collect(Collectors.toSet());
    }

    @Override
    public Set<UUID> onDesktopAmong(Collection<UUID> userIds) {
        return userIds.stream().filter(id -> {
            var connections = sessions.get(id);
            return connections != null && connections.values().stream().anyMatch(Conn::desktop);
        }).collect(Collectors.toSet());
    }

    @Override
    public Set<UUID> viewingAmong(Collection<UUID> userIds, UUID conversationId) {
        return userIds.stream().filter(id -> {
            var connections = sessions.get(id);
            return connections != null
                && connections.values().stream().anyMatch(c -> !c.away() && conversationId.equals(c.viewing()));
        }).collect(Collectors.toSet());
    }

    /** 这些人里不是 offline 的，各自是什么状态（online、away、busy、dnd、brb）。 */
    Map<UUID, String> statusAmong(Collection<UUID> userIds) {
        var result = new LinkedHashMap<UUID, String>();
        for (var id : userIds) {
            var status = statusOf(id, sessions.get(id));
            if (status != Status.OFFLINE) {
                result.put(id, status.value());
            }
        }
        return result;
    }

    /**
     * 改一个人的连接表，并在同一把锁里（ConcurrentHashMap.compute 按 key 加锁）比较前后状态。
     * 状态变了不马上推，而是约一下 PUSH_DELAY 之后推（见 flush）。
     */
    private void update(UUID userId, Duration idle, UnaryOperator<Map<String, Conn>> change) {
        var changed = new boolean[1];
        var lostOne = new boolean[1];
        var stopped = new boolean[1];
        var after = new Status[1];
        sessions.compute(userId, (id, current) -> {
            var old = current == null ? Map.<String, Conn>of() : current;
            var next = change.apply(old);
            stopped[0] = inUse(old) && !inUse(next);
            after[0] = statusOf(id, next);
            changed[0] = statusOf(id, old) != after[0];
            lostOne[0] = changed[0] && next.size() < old.size();
            return next.isEmpty() ? null : next;
        });
        // 「显示为离线」的人不留最后在线时间：不然同事从「最后在线 2 分钟前」看出他其实刚才在。
        // 「显示为离开」的人动没动也不能看出来，只在断开时记。别的（自动、忙碌、请勿打扰、马上回来）从在用变成没在用时记，
        // 离开着断开的早就记过了
        var choice = choices.of(userId).orElse(null);
        if (choice == PresenceChoices.Choice.AWAY) {
            if (changed[0] && after[0] == Status.OFFLINE) {
                recordLastSeen(userId, Instant.now());
            }
        } else if (choice != PresenceChoices.Choice.OFFLINE && stopped[0]) {
            recordLastSeen(userId, Instant.now().minus(idle));
        }
        if (lostOne[0]) {
            dropped.add(userId);
        }
        if (changed[0] && pending.add(userId)) {
            schedule(userId, false);
        }
    }

    /** 约 PUSH_DELAY 之后推这个人。应用正在关（线程池已经停了）就不推了，连接表照样记着。 */
    private void schedule(UUID userId, boolean retry) {
        try {
            pushes.schedule(() -> flush(userId, retry), PUSH_DELAY.toMillis(), TimeUnit.MILLISECONDS);
        } catch (RejectedExecutionException e) {
            pending.remove(userId);
        }
    }

    /**
     * 到点了：推这个人「现在」的状态，和上次推过的一样就不推。
     * 只在 pushes 这一个线程里跑，所以推送按顺序发出、最后一条总是最新状态；lastPushed 也只有这里碰。
     * 先从 pending 里拿掉再读状态：读完之后再有变化，会重新约一次。
     * 断开又连上、变回了原样的（刷新网页）：刚好在那一下拉名单的同事拿到的是断开时的样子，不再推一次就一直错着。
     * 再等一个 PUSH_DELAY 才推这一次：他多半也是刚打开网页，先拉名单、过一会儿连接才好，推早了收不到。
     * 推送出错时不记成「推过了」，再约一次重试（只重试一次，免得推送通道一直坏着时每秒刷日志）；
     * 重试也失败就等这个人下次变化时再推。
     */
    private void flush(UUID userId, boolean retry) {
        pending.remove(userId);
        var wasDropped = dropped.remove(userId);
        var current = statusOf(userId, sessions.get(userId));
        if (current == lastPushed.getOrDefault(userId, Status.OFFLINE)) {
            if (wasDropped) {
                lastPushed.put(userId, null);
                if (pending.add(userId)) {
                    schedule(userId, false);
                }
            }
            return;
        }
        try {
            announce(userId, current);
        } catch (RuntimeException e) {
            log.warn("presence push for {} failed{}: {}", userId, retry ? " again" : "", e.toString());
            if (!retry && pending.add(userId)) {
                schedule(userId, true);
            }
            return;
        }
        if (current == Status.OFFLINE) {
            lastPushed.remove(userId); // 不在线的人不留记录，内存不会越涨越多
        } else {
            lastPushed.put(userId, current);
        }
    }

    @PreDestroy
    void shutdown() {
        pushes.shutdownNow();
        try {
            // 和平时断开一样：「显示为离线」的人不留最后在线时间
            lastSeen.recordAll(sessions.keySet().stream()
                .filter(id -> choices.of(id).orElse(null) != PresenceChoices.Choice.OFFLINE)
                // 离开着的早就记过了，不能写成「刚刚」
                .filter(id -> choices.of(id).orElse(null) == PresenceChoices.Choice.AWAY || inUse(sessions.get(id)))
                .collect(Collectors.toSet()), Instant.now());
        } catch (RuntimeException e) {
            log.warn("could not record last seen on shutdown: {}", e.toString());
        }
    }

    /** 记最后在线时间。记不上（数据库暂时连不上）只少一条「最后在线」，不影响在线状态和推送。 */
    private void recordLastSeen(UUID userId, Instant at) {
        try {
            lastSeen.record(userId, at);
        } catch (RuntimeException e) {
            log.warn("could not record last seen for {}: {}", userId, e.toString());
        }
    }

    private static Map<String, Conn> with(Map<String, Conn> current, String sessionId, boolean away, UUID viewing, Long seq) {
        var old = current.get(sessionId);
        if (old != null && seq != null && seq <= old.seq()) {
            return current; // 晚到的旧上报
        }
        var conn = new Conn(away, seq != null ? seq : old != null ? old.seq() : -1, old != null && old.desktop(), viewing);
        if (conn.equals(old)) {
            return current;
        }
        var next = new HashMap<>(current);
        next.put(sessionId, conn);
        return Map.copyOf(next);
    }

    /** 有没有一个连接上人在用（不管他设了什么状态） */
    private static boolean inUse(Map<String, Conn> connections) {
        return connections != null && connections.values().stream().anyMatch(c -> !c.away());
    }

    /**
     * 这些人里此刻正在用、也看得出在用的（在线、忙碌、请勿打扰、马上回来）：最后在线就是现在，last_seen 里的是以前的。
     * 设了「显示为离开」「显示为离线」的不算，不能看出来
     */
    Set<UUID> inUseAmong(Collection<UUID> userIds) {
        return userIds.stream().filter(id -> {
            var connections = sessions.get(id);
            var status = statusOf(id, connections);
            return inUse(connections) && status != Status.AWAY && status != Status.OFFLINE;
        }).collect(Collectors.toSet());
    }

    private Status statusOf(UUID userId, Map<String, Conn> connections) {
        if (connections == null || connections.isEmpty()) {
            return Status.OFFLINE;
        }
        var choice = choices.of(userId).orElse(null);
        if (choice != null) {
            return switch (choice) {
                case BUSY -> Status.BUSY;
                case DND -> Status.DND;
                case BRB -> Status.BRB;
                case AWAY -> Status.AWAY;
                case OFFLINE -> Status.OFFLINE;
            };
        }
        return inUse(connections) ? Status.ONLINE : Status.AWAY;
    }

    private void announce(UUID userId, Status status) {
        // 只推给同公司在线的同事：不在线的推了也收不到（重连时会重新拉在线列表），人多时白白堵住推送通道；
        // 别的公司的人看不到他（ADR-0025）
        var colleagues = new HashSet<>(onlineAmong(users.colleagueIds(userId)));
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
