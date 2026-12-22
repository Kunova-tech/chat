package app.chat.realtime.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.Mockito.mock;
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

            tracker.report(ben::toString, "app", true, null, 1L);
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

            tracker.report(ann::toString, "phone", false, chat, 2L);
            assertThat(tracker.viewingAmong(List.of(ann, ben), chat)).containsExactly(ann);
            assertThat(tracker.viewingAmong(List.of(ann), UUID.randomUUID())).isEmpty();
            tracker.report(ann::toString, "phone", false, null, 1L);
            assertThat(tracker.viewingAmong(List.of(ann), chat)).containsExactly(ann);

            tracker.report(ann::toString, "phone", true, chat, 3L);
            assertThat(tracker.viewingAmong(List.of(ann), chat)).isEmpty();
            tracker.report(ann::toString, "phone", false, chat, 4L);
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
            tracker.report(ann::toString, "s1", true, null, 1L);
            assertThat(tracker.statusAmong(List.of(ann))).containsEntry(ann, "away");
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
