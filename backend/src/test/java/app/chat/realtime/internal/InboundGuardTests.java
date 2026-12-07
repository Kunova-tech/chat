package app.chat.realtime.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.security.Principal;
import org.junit.jupiter.api.Test;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageDeliveryException;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;

/** 客户端能发的帧：SEND 只放行 /app/presence，其他写操作还是走 HTTP。 */
class InboundGuardTests {

    private final WebSocketConfig.InboundGuard guard = new WebSocketConfig.InboundGuard();

    private static Message<byte[]> send(String destination) {
        var accessor = StompHeaderAccessor.create(StompCommand.SEND);
        accessor.setDestination(destination);
        accessor.setUser((Principal) () -> "00000000-0000-0000-0000-000000000001");
        accessor.setLeaveMutable(true);
        return MessageBuilder.createMessage(new byte[0], accessor.getMessageHeaders());
    }

    @Test
    void onlyPresenceReportsMayBeSent() {
        var ok = send("/app/presence");
        assertThat(guard.preSend(ok, null)).isSameAs(ok);
        for (var other : new String[] {"/app/presence/x", "/app/other", "/queue/events", "/user/queue/events", "/app"}) {
            assertThatThrownBy(() -> guard.preSend(send(other), null))
                .as(other).isInstanceOf(MessageDeliveryException.class);
        }
        var noDestination = StompHeaderAccessor.create(StompCommand.SEND);
        noDestination.setLeaveMutable(true);
        assertThatThrownBy(() -> guard.preSend(MessageBuilder.createMessage(new byte[0],
            noDestination.getMessageHeaders()), null)).isInstanceOf(MessageDeliveryException.class);
    }
}
