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
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.web.socket.messaging.SessionConnectedEvent;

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
        var tracker = new PresenceTracker(directory(), pusher, mock(LastSeenRepository.class));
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
        var tracker = new PresenceTracker(directory(), (userIds, event) -> { }, mock(LastSeenRepository.class));
        tracker.shutdown();
        assertThatCode(() -> tracker.connected(connectedEvent(ann, "s1"))).doesNotThrowAnyException();
        assertThat(tracker.isOnline(ann)).isTrue();
    }
}
