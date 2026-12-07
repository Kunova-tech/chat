package app.chat.realtime.internal;

import org.springframework.messaging.Message;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.stereotype.Controller;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/**
 * 页面通过 WebSocket 报「这个连接现在有没有人在用」：SEND /app/presence，正文 {"away": true/false, "seq": 递增序号}。
 * seq 可以不带（旧页面）；带了的话服务器丢掉比已收到的更旧的上报。
 * 这是客户端唯一能发的帧（别的写操作都走 HTTP）。格式不对的直接丢掉，不报错、不记日志。
 */
@Controller
class PresenceReports {

    private static final JsonMapper JSON = JsonMapper.builder().build();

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
            report.away(), report.seq());
    }

    private record Report(boolean away, Long seq) {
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
            return new Report(node.path("away").asBoolean(), seq.isMissingNode() ? null : seq.asLong());
        } catch (JacksonException e) {
            return null;
        }
    }
}
