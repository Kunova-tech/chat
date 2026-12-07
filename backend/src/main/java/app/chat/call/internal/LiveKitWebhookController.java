package app.chat.call.internal;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * LiveKit 服务器告诉我们谁进了、谁走了、房间关了。不用登录、不要防伪令牌（SecurityConfig 放行），
 * 靠 Authorization 里的签名认人：签名不对回 401。房间名就是通话 id，参与者的 identity 就是用户 id。
 * 别的事件、认不出的房间都回 200，免得 LiveKit 一直重发。
 */
@RestController
class LiveKitWebhookController {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final LiveKitTokens tokens;
    private final CallService calls;
    private final Clock clock;

    LiveKitWebhookController(LiveKitTokens tokens, CallService calls, Clock clock) {
        this.tokens = tokens;
        this.calls = calls;
        this.clock = clock;
    }

    @PostMapping(path = "/api/livekit/webhook", consumes = "*/*")
    ResponseEntity<Void> receive(@RequestHeader(name = "Authorization", required = false) String authorization,
                                 @RequestBody(required = false) byte[] body) {
        if (authorization != null && authorization.regionMatches(true, 0, "Bearer ", 0, 7)) {
            authorization = authorization.substring(7);
        }
        if (!tokens.verifyWebhook(authorization, body)) {
            return ResponseEntity.status(401).build();
        }
        JsonNode event;
        try {
            event = JSON.readTree(body);
        } catch (RuntimeException e) {
            return ResponseEntity.ok().build();
        }
        var callId = uuid(event.path("room").path("name"));
        if (callId.isEmpty()) {
            return ResponseEntity.ok().build();
        }
        var at = createdAt(event.path("createdAt"));
        // sid 是这一个连接的编号：同一个人换设备、重连时 identity 不变，sid 变
        var participant = event.path("participant");
        var sid = participant.path("sid").isString() && !participant.path("sid").asString().isBlank()
            ? participant.path("sid").asString() : null;
        switch (event.path("event").asString("")) {
            case "participant_joined" -> uuid(participant.path("identity"))
                .ifPresent(user -> calls.participantJoined(callId.get(), user, sid, at));
            case "participant_left" -> uuid(participant.path("identity"))
                .ifPresent(user -> calls.participantLeft(callId.get(), user, sid, at));
            case "room_finished" -> calls.roomFinished(callId.get());
            default -> { }
        }
        return ResponseEntity.ok().build();
    }

    private static Optional<UUID> uuid(JsonNode node) {
        try {
            return node.isString() ? Optional.of(UUID.fromString(node.asString())) : Optional.empty();
        } catch (IllegalArgumentException e) {
            return Optional.empty();
        }
    }

    /** 事件发生的时间（秒，JSON 里可能是数字也可能是字符串）；没有就用现在。 */
    private Instant createdAt(JsonNode node) {
        try {
            if (node.isNumber()) {
                return Instant.ofEpochSecond(node.asLong());
            }
            if (node.isString() && !node.asString().isBlank()) {
                return Instant.ofEpochSecond(Long.parseLong(node.asString().trim()));
            }
        } catch (RuntimeException e) {
            // 认不出就用现在
        }
        return clock.instant();
    }
}
