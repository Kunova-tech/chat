package app.chat.realtime.internal;

import java.time.Duration;
import java.util.UUID;
import org.springframework.messaging.Message;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.stereotype.Controller;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 页面通过 WebSocket 报「这个连接现在有没有人在用」：SEND /app/presence，正文 {"away": true/false, "viewing": "会话 id" 或 null, "seq": 递增序号, "idleMs": 多久没动了}。
 * viewing 是这个页面正看着的会话（打开着、窗口在前台），旧页面不带，当作没在看。
 * idleMs 只在离开时有用（最后在线时间从那时算），不带、乱填的当 0。
 * seq 可以不带（旧页面）；带了的话服务器丢掉比已收到的更旧的上报。
 * 这是客户端唯一能发的帧（别的写操作都走 HTTP）。格式不对的直接丢掉，不报错、不记日志。
 */
@Controller
class PresenceReports {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static final Duration MAX_IDLE = Duration.ofDays(30);

    private final PresenceTracker tracker;

    PresenceReports(PresenceTracker tracker) {
        this.tracker = tracker;
    }

    @MessageMapping("/presence")
    void report(Message<?> message) {
        if (!(message.getPayload() instanceof byte[] body) || body.length == 0) {
            return;
        }
        var report = parse(body);
        if (report == null) {
            return;
        }
        var headers = message.getHeaders();
        tracker.report(SimpMessageHeaderAccessor.getUser(headers), SimpMessageHeaderAccessor.getSessionId(headers),
            report.away(), report.viewing(), report.seq(), report.idle());
    }

    private record Report(boolean away, UUID viewing, Long seq, Duration idle) {
    }

    private static Duration idle(JsonNode ms) {
        var valid = ms.isIntegralNumber() && ms.canConvertToLong() && ms.asLong() > 0 && ms.asLong() <= MAX_IDLE.toMillis();
        return valid ? Duration.ofMillis(ms.asLong()) : Duration.ZERO;
    }

    private static Report parse(byte[] body) {
        try {
            var node = JSON.readTree(body);
            if (node == null || !node.isObject() || !node.path("away").isBoolean()) {
                return null;
            }
            var seq = node.path("seq");
            if (!seq.isMissingNode() && !(seq.canConvertToLong() && seq.isIntegralNumber() && seq.asLong() >= 0)) {
                return null; // seq 带了但不是非负整数：当格式不对，丢掉
            }
            var viewing = node.path("viewing");
            if (!viewing.isMissingNode() && !viewing.isNull() && !viewing.isString()) {
                return null;
            }
            return new Report(node.path("away").asBoolean(), viewing.isString() ? UUID.fromString(viewing.asString()) : null, seq.isMissingNode() ? null : seq.asLong(),
                idle(node.path("idleMs")));
        } catch (JacksonException | IllegalArgumentException e) {
            return null;
        }
    }
}
