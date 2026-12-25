package app.chat.call.internal;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 通过 LiveKit 的服务端接口（RoomService，Twirp：POST /twirp/livekit.RoomService/ListParticipants，JSON）
 * 问一个房间里有几个人。令牌用同一对密钥签，只给这个房间的 roomAdmin 权限。
 *
 * <p>地址：chat.livekit.api-url（正式环境是容器网络里的 http://livekit:7880）；没设时由浏览器连的地址换成 http(s)。
 * 连不上时只在第一次记一行日志（不带密钥和令牌），恢复后再记一行。
 */
@Component
class LiveKitRoomClient implements LiveKitRooms {

    private static final Logger log = LoggerFactory.getLogger(LiveKitRoomClient.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Duration TIMEOUT = Duration.ofSeconds(5);

    private final LiveKitProperties props;
    private final LiveKitTokens tokens;
    private final String apiUrl;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(TIMEOUT)
        .followRedirects(HttpClient.Redirect.NEVER).build();
    private final AtomicBoolean failing = new AtomicBoolean(false);

    LiveKitRoomClient(LiveKitProperties props, LiveKitTokens tokens, @Value("${chat.livekit.api-url:}") String apiUrl) {
        this.props = props;
        this.tokens = tokens;
        this.apiUrl = apiBase(apiUrl, props.url());
    }

    /** 服务端接口的地址：设了就用设的，否则把 ws:// 换成 http://、wss:// 换成 https://。 */
    static String apiBase(String apiUrl, String url) {
        String base = LiveKitProperties.notBlank(apiUrl) ? apiUrl.trim() : url == null ? "" : url.trim()
            .replaceFirst("^ws://", "http://").replaceFirst("^wss://", "https://");
        return base.endsWith("/") ? base.substring(0, base.length() - 1) : base;
    }

    @Override
    public OptionalInt participantCount(String room) {
        var list = list(room);
        return list.isPresent() ? OptionalInt.of(list.get().size()) : OptionalInt.empty();
    }

    @Override
    public Optional<Map<String, String>> connected(String room) {
        return list(room).map(LiveKitRoomClient::active);
    }

    /** 房间里的参加者（LiveKit 的 ParticipantInfo）；不知道时是空 */
    private Optional<List<JsonNode>> list(String room) {
        if (!props.configured() || !apiUrl.startsWith("http")) {
            return Optional.empty();
        }
        try {
            var request = HttpRequest.newBuilder(URI.create(apiUrl + "/twirp/livekit.RoomService/ListParticipants"))
                .timeout(TIMEOUT)
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer " + tokens.adminToken(room, Duration.ofMinutes(1)))
                .POST(HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(Map.of("room", room))))
                .build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            var result = parse(response.statusCode(), response.body());
            if (result.isEmpty()) {
                markFailing("HTTP " + response.statusCode());
            } else if (failing.compareAndSet(true, false)) {
                log.info("LiveKit room check works again");
            }
            return result;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Optional.empty();
        } catch (Exception e) {
            markFailing(e.getClass().getSimpleName());
            return Optional.empty();
        }
    }

    /** 200 → 参加者；Twirp 的 not_found（房间不在了）→ 没有人；别的都算不知道。 */
    static Optional<List<JsonNode>> parse(int status, String body) {
        try {
            JsonNode json = JSON.readTree(body == null || body.isBlank() ? "{}" : body);
            if (status == 200) {
                JsonNode list = json.path("participants");
                return list.isMissingNode() || list.isNull() ? Optional.of(List.of())
                    : list.isArray() ? Optional.of(list.valueStream().toList()) : Optional.empty();
            }
            if (status == 404 && "not_found".equals(json.path("code").asString(""))) {
                return Optional.of(List.of());
            }
        } catch (RuntimeException e) {
            // 看不懂的回答：当作不知道
        }
        return Optional.empty();
    }

    /** 已经连好的人（state 是 ACTIVE）：identity → sid */
    static Map<String, String> active(List<JsonNode> participants) {
        var result = new HashMap<String, String>();
        for (var p : participants) {
            if ("ACTIVE".equals(p.path("state").asString("")) && p.path("identity").isString()) {
                result.put(p.path("identity").asString(), p.path("sid").asString(""));
            }
        }
        return result;
    }

    private void markFailing(String why) {
        if (failing.compareAndSet(false, true)) {
            log.warn("LiveKit room check failed ({}); calls are not ended on that basis", why);
        }
    }
}
