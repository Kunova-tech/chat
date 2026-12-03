package app.chat.realtime;

import java.time.Instant;
import java.util.UUID;

/** 推送给客户端的事件外壳，格式见 docs/events.md。 */
public record RealtimeEvent(String type, UUID conversationId, Long seq, Instant occurredAt, Object data) {

    public static RealtimeEvent of(String type, UUID conversationId, Long seq, Object data) {
        return new RealtimeEvent(type, conversationId, seq, Instant.now(), data);
    }
}
