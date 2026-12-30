package app.chat.realtime.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import app.chat.identity.UserDirectory;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import java.security.Principal;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.messaging.SessionConnectedEvent;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

/** PresenceTracker 本身（不起 Spring）：推送失败要重试，关掉以后再有连接也不能抛错。 */
class PresenceTrackerTests {

    private final UUID ann = UUID.randomUUID();
    private final UUID ben = UUID.randomUUID();

    private UserDirectory directory() {
        var users = mock(UserDirectory.class);
        when(users.colleagueIds(org.mockito.ArgumentMatchers.any())).thenReturn(Set.of(ann, ben));
        return users;
    }

    private SessionConnectedEvent connectedEvent(UUID userId, String sessionId) {
        var accessor = StompHeaderAccessor.create(StompCommand.CONNECTED);
        accessor.setSessionId(sessionId);
        var message = MessageBuilder.createMessage(new byte[0], accessor.getMessageHeaders());
        Principal principal = userId::toString;
        return new SessionConnectedEvent(this, message, principal);
    }

    /** 等到 list 至少有 n 个，最多等 millis。 */
    private static void awaitSize(List<?> list, int n, long millis) throws InterruptedException {
        var deadline = System.currentTimeMillis() + millis;
        while (list.size() < n && System.currentTimeMillis() < deadline) {
            Thread.sleep(50);
        }
    }

    @Test
    void aFailedPushIsRetried() throws Exception {
        var attempts = new AtomicInteger();
        var delivered = new CopyOnWriteArrayList<RealtimeEvent>();
        EventPusher pusher = (userIds, event) -> {
            if (attempts.incrementAndGet() == 1) {
                throw new IllegalStateException("broker down");
            }
            delivered.add(event);
        };
        var tracker = new PresenceTracker(directory(), pusher, mock(LastSeenRepository.class), PresenceChoices.inMemory());
        try {
            tracker.connected(connectedEvent(ann, "s1"));
            tracker.connected(connectedEvent(ben, "s2"));
            awaitSize(delivered, 2, 5_000);
            // 两个人各推一次；Ann 那次第一次失败了，重试后照样推出去
            assertThat(attempts.get()).isEqualTo(3);
            assertThat(delivered).hasSize(2);
        } finally {
            tracker.shutdown();
        }
    }

    @Test
    void aConnectionAfterShutdownDoesNotThrow() {
        var tracker = new PresenceTracker(directory(), (userIds, event) -> { }, mock(LastSeenRepository.class), PresenceChoices.inMemory());
        tracker.shutdown();
        assertThatCode(() -> tracker.connected(connectedEvent(ann, "s1"))).doesNotThrowAnyException();
        assertThat(tracker.isOnline(ann)).isTrue();
    }

    private SessionConnectedEvent desktopConnectedEvent(UUID userId, String sessionId) {
        var connect = StompHeaderAccessor.create(StompCommand.CONNECT);
        connect.addNativeHeader("chat-client", "desktop");
        var accessor = StompHeaderAccessor.create(StompCommand.CONNECTED);
        accessor.setSessionId(sessionId);
        accessor.setHeader(SimpMessageHeaderAccessor.CONNECT_MESSAGE_HEADER,
            MessageBuilder.createMessage(new byte[0], connect.getMessageHeaders()));
        var message = MessageBuilder.createMessage(new byte[0], accessor.getMessageHeaders());
        Principal principal = userId::toString;
        return new SessionConnectedEvent(this, message, principal);
    }

    /** 桌面版的连接（CONNECT 带 chat-client: desktop）记下来；离开、回来的上报不会把它弄丢，断开就没了 */
    @Test
    void desktopConnectionsAreKnown() {
        var tracker = new PresenceTracker(directory(), (userIds, event) -> { }, mock(LastSeenRepository.class), PresenceChoices.inMemory());
        try {
            tracker.connected(connectedEvent(ann, "web"));
            tracker.connected(desktopConnectedEvent(ben, "app"));
            assertThat(tracker.onDesktopAmong(List.of(ann, ben))).containsExactly(ben);

            tracker.report(ben::toString, "app", true, null, 1L, java.time.Duration.ZERO);
            assertThat(tracker.onDesktopAmong(List.of(ben))).containsExactly(ben);

            tracker.disconnected(new SessionDisconnectEvent(this,
                MessageBuilder.createMessage(new byte[0], StompHeaderAccessor.create(StompCommand.DISCONNECT).getMessageHeaders()),
                "app", CloseStatus.NORMAL, ben::toString));
            assertThat(tracker.onDesktopAmong(List.of(ben))).isEmpty();
        } finally {
            tracker.shutdown();
        }
    }

    /** 正看着哪个会话：离开了、换了会话、断开了就不算；晚到的旧上报不管 */
    @Test
    void knowsWhoIsLookingAtAConversation() {
        var tracker = new PresenceTracker(directory(), (userIds, event) -> { }, mock(LastSeenRepository.class), PresenceChoices.inMemory());
        var chat = UUID.randomUUID();
        try {
            tracker.connected(connectedEvent(ann, "phone"));
            tracker.connected(connectedEvent(ann, "pc"));
            assertThat(tracker.viewingAmong(List.of(ann, ben), chat)).isEmpty();

            tracker.report(ann::toString, "phone", false, chat, 2L, java.time.Duration.ZERO);
            assertThat(tracker.viewingAmong(List.of(ann, ben), chat)).containsExactly(ann);
            assertThat(tracker.viewingAmong(List.of(ann), UUID.randomUUID())).isEmpty();
            tracker.report(ann::toString, "phone", false, null, 1L, java.time.Duration.ZERO);
            assertThat(tracker.viewingAmong(List.of(ann), chat)).containsExactly(ann);

            tracker.report(ann::toString, "phone", true, chat, 3L, java.time.Duration.ZERO);
            assertThat(tracker.viewingAmong(List.of(ann), chat)).isEmpty();
            tracker.report(ann::toString, "phone", false, chat, 4L, java.time.Duration.ZERO);
            tracker.disconnected(new SessionDisconnectEvent(this,
                MessageBuilder.createMessage(new byte[0], StompHeaderAccessor.create(StompCommand.DISCONNECT).getMessageHeaders()),
                "phone", CloseStatus.NORMAL, ann::toString));
            assertThat(tracker.viewingAmong(List.of(ann), chat)).isEmpty();
        } finally {
            tracker.shutdown();
        }
    }

    /** 自己设的状态：连着时显示设的那个，「显示为离线」的同事看着是离线；一个连接都没有照样离线；回到「有空」又按在用算 */
    @Test
    void aChosenStatusShowsWhileConnected() {
        var lastSeen = mock(LastSeenRepository.class);
        var tracker = new PresenceTracker(directory(), (userIds, event) -> { }, lastSeen, PresenceChoices.inMemory());
        try {
            tracker.choose(ann, PresenceChoices.Choice.BUSY);
            assertThat(tracker.statusAmong(List.of(ann))).isEmpty();

            tracker.connected(connectedEvent(ann, "s1"));
            assertThat(tracker.statusAmong(List.of(ann))).containsEntry(ann, "busy");

            tracker.choose(ann, PresenceChoices.Choice.DND);
            assertThat(tracker.statusAmong(List.of(ann))).containsEntry(ann, "dnd");
            assertThat(tracker.doNotDisturbAmong(List.of(ann, ben))).containsExactly(ann);

            tracker.choose(ann, PresenceChoices.Choice.OFFLINE);
            assertThat(tracker.statusAmong(List.of(ann))).isEmpty();
            assertThat(tracker.visibleOnlineAmong(List.of(ann))).isEmpty();
            // 推送、通知还是按真的连接算
            assertThat(tracker.isOnline(ann)).isTrue();

            tracker.choose(ann, null);
            assertThat(tracker.statusAmong(List.of(ann))).containsEntry(ann, "online");
            tracker.report(ann::toString, "s1", true, null, 1L, java.time.Duration.ZERO);
            assertThat(tracker.statusAmong(List.of(ann))).containsEntry(ann, "away");
        } finally {
            tracker.shutdown();
        }
    }

    private SessionDisconnectEvent disconnectedEvent(UUID userId, String sessionId) {
        return new SessionDisconnectEvent(this,
            MessageBuilder.createMessage(new byte[0], StompHeaderAccessor.create(StompCommand.DISCONNECT).getMessageHeaders()),
            sessionId, CloseStatus.NORMAL, userId::toString);
    }

    /**
     * 选「显示为离线」要像真的下线：本来看得到在线的，这一刻记进最后在线（不然资料卡上还是上一次下线的旧时间，一看就知道在隐身）。
     * 本来就看不到在线的（没连着、已经隐身）不记，隐身以后断开也不记
     */
    @Test
    void choosingToLookOfflineIsRecordedLikeReallyLeaving() {
        var lastSeen = mock(LastSeenRepository.class);
        var tracker = new PresenceTracker(directory(), (userIds, event) -> { }, lastSeen, PresenceChoices.inMemory());
        try {
            tracker.choose(ann, PresenceChoices.Choice.OFFLINE); // 没连着
            tracker.connected(connectedEvent(ann, "s1")); // 隐身着连上
            tracker.choose(ann, PresenceChoices.Choice.OFFLINE); // 已经隐身
            tracker.choose(ann, null);
            verify(lastSeen, never()).record(any(), any());

            tracker.choose(ann, PresenceChoices.Choice.OFFLINE);
            verify(lastSeen, times(1)).record(eq(ann), any());

            // 忙碌、离开也看得到在线
            tracker.choose(ann, PresenceChoices.Choice.BUSY);
            tracker.choose(ann, PresenceChoices.Choice.OFFLINE);
            verify(lastSeen, times(2)).record(eq(ann), any());

            tracker.disconnected(disconnectedEvent(ann, "s1"));
            verify(lastSeen, times(2)).record(eq(ann), any());
        } finally {
            tracker.shutdown();
        }
    }

    /** 关于 userId 的 presence.changed，按推送的先后：推给谁、什么状态 */
    private record Pushed(Set<UUID> to, String status) {
    }

    private static EventPusher recordingAbout(UUID userId, List<Pushed> pushed) {
        return (userIds, event) -> {
            if (event.data() instanceof PresenceTracker.Change change && change.userId().equals(userId)) {
                pushed.add(new Pushed(Set.copyOf(userIds), change.status()));
            }
        };
    }

    /** 刷新网页：断开马上又连上。这一下里拉名单的同事拿到的是「离线」，所以变回原样也要推一次现在的状态，只推一次 */
    @Test
    void aReloadIsPushedOnceEvenThoughNothingChangedInTheEnd() throws Exception {
        var pushed = new CopyOnWriteArrayList<Pushed>();
        var tracker = new PresenceTracker(directory(), recordingAbout(ann, pushed), mock(LastSeenRepository.class),
            PresenceChoices.inMemory());
        try {
            tracker.connected(connectedEvent(ben, "ben"));
            tracker.connected(connectedEvent(ann, "before"));
            awaitSize(pushed, 1, 5_000);

            tracker.disconnected(disconnectedEvent(ann, "before"));
            assertThat(tracker.statusAmong(List.of(ann))).isEmpty(); // Ben 这时拉名单，Ann 不在里面
            tracker.connected(connectedEvent(ann, "after"));

            awaitSize(pushed, 2, 5_000);
            Thread.sleep(2_500);
            assertThat(pushed).containsExactly(new Pushed(Set.of(ben), "online"), new Pushed(Set.of(ben), "online"));
        } finally {
            tracker.shutdown();
        }
    }

    /** 同事自己也刚打开网页：先拉了名单，连接要过一会儿才好。改正的那次推送要等他连上，不能在他连上之前就推完了 */
    @Test
    void aColleagueStillConnectingIsCorrectedToo() throws Exception {
        var pushed = new CopyOnWriteArrayList<Pushed>();
        var tracker = new PresenceTracker(directory(), recordingAbout(ann, pushed), mock(LastSeenRepository.class),
            PresenceChoices.inMemory());
        try {
            tracker.connected(connectedEvent(ann, "before"));
            awaitSize(pushed, 1, 5_000);

            tracker.disconnected(disconnectedEvent(ann, "before"));
            Thread.sleep(700);
            assertThat(tracker.statusAmong(List.of(ann))).isEmpty(); // Ben 的页面这时拉名单
            tracker.connected(connectedEvent(ann, "after"));
            Thread.sleep(500);
            tracker.connected(connectedEvent(ben, "ben"));

            Thread.sleep(2_500);
            assertThat(pushed).contains(new Pushed(Set.of(ben), "online"));
        } finally {
            tracker.shutdown();
        }
    }

    /** 隐身的人刷新网页：同事看着一直是离线，什么都不推 */
    @Test
    void aReloadWhileLookingOfflineIsNotPushed() throws Exception {
        var pushed = new CopyOnWriteArrayList<Pushed>();
        var tracker = new PresenceTracker(directory(), recordingAbout(ann, pushed), mock(LastSeenRepository.class),
            PresenceChoices.inMemory());
        try {
            tracker.choose(ann, PresenceChoices.Choice.OFFLINE);
            tracker.connected(connectedEvent(ann, "before"));
            tracker.disconnected(disconnectedEvent(ann, "before"));
            tracker.connected(connectedEvent(ann, "after"));
            Thread.sleep(2_500);
            assertThat(pushed).isEmpty();
        } finally {
            tracker.shutdown();
        }
    }

    /** 服务器关的时候记还连着的人的最后在线时间，但「显示为离线」的不记：和平时断开一样 */
    @Test
    void shuttingDownDoesNotGiveAwayPeopleShownAsOffline() {
        var lastSeen = mock(LastSeenRepository.class);
        var tracker = new PresenceTracker(directory(), (userIds, event) -> { }, lastSeen, PresenceChoices.inMemory());
        tracker.connected(connectedEvent(ann, "s1"));
        tracker.connected(connectedEvent(ben, "s2"));
        tracker.choose(ann, PresenceChoices.Choice.OFFLINE);
        tracker.shutdown();
        org.mockito.Mockito.verify(lastSeen).recordAll(org.mockito.ArgumentMatchers.eq(java.util.Set.of(ben)),
            org.mockito.ArgumentMatchers.any());
    }

    /** 设了状态马上推给同事，自己别的设备也收到 presence.chosen */
    @Test
    void choosingAStatusIsPushed() throws Exception {
        var delivered = new CopyOnWriteArrayList<RealtimeEvent>();
        var tracker = new PresenceTracker(directory(), (userIds, event) -> delivered.add(event), mock(LastSeenRepository.class),
            PresenceChoices.inMemory());
        try {
            tracker.connected(connectedEvent(ann, "s1"));
            awaitSize(delivered, 1, 5_000);
            tracker.choose(ann, PresenceChoices.Choice.BRB);
            awaitSize(delivered, 3, 5_000);
            assertThat(delivered).extracting(RealtimeEvent::type).contains("presence.chosen");
            assertThat(delivered.stream().filter(e -> e.type().equals("presence.changed")).toList()).hasSize(2);
        } finally {
            tracker.shutdown();
        }
    }
}
