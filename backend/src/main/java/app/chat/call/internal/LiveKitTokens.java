package app.chat.call.internal;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 给 LiveKit 发入场券（JWT），并检查 LiveKit 发来的 webhook 签名。不用第三方 JWT 库。 */
@Component
@EnableConfigurationProperties(LiveKitProperties.class)
public class LiveKitTokens {

    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final LiveKitProperties props;

    public LiveKitTokens(LiveKitProperties props) {
        this.props = props;
    }

    /** 进某个房间的入场券：能进房、发布和订阅音视频、发数据。 */
    public String joinToken(String room, UUID userId, String displayName, Duration ttl) {
        long now = Instant.now().getEpochSecond();
        Map<String, Object> video = new LinkedHashMap<>();
        video.put("room", room);
        video.put("roomJoin", true);
        video.put("canPublish", true);
        video.put("canSubscribe", true);
        video.put("canPublishData", true);
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", props.apiKey());
        claims.put("sub", userId.toString());
        claims.put("name", displayName);
        claims.put("nbf", now);
        claims.put("exp", now + ttl.toSeconds());
        claims.put("video", video);
        return signed(claims);
    }

    /** 后端自己问 LiveKit 房间情况用的令牌：只能管这一个房间（roomAdmin），不能进房。 */
    public String adminToken(String room, Duration ttl) {
        long now = Instant.now().getEpochSecond();
        Map<String, Object> video = new LinkedHashMap<>();
        video.put("room", room);
        video.put("roomAdmin", true);
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", props.apiKey());
        claims.put("nbf", now);
        claims.put("exp", now + ttl.toSeconds());
        claims.put("video", video);
        return signed(claims);
    }

    private String signed(Map<String, Object> claims) {
        String header = B64.encodeToString("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8));
        String payload = B64.encodeToString(JSON.writeValueAsBytes(claims));
        return header + "." + payload + "." + sign(header + "." + payload);
    }

    /** webhook 的 Authorization 是 LiveKit 用同一对密钥签的 JWT：签名、发行者、有效期都对，且里面的 sha256 等于请求体的哈希。 */
    public boolean verifyWebhook(String authorizationHeader, byte[] body) {
        try {
            if (authorizationHeader == null || body == null) {
                return false;
            }
            String[] parts = authorizationHeader.trim().split("[.]", -1);
            if (parts.length != 3) {
                return false;
            }
            byte[] expected = sign(parts[0] + "." + parts[1]).getBytes(StandardCharsets.UTF_8);
            if (!MessageDigest.isEqual(expected, parts[2].getBytes(StandardCharsets.UTF_8))) {
                return false;
            }
            JsonNode claims = JSON.readTree(Base64.getUrlDecoder().decode(parts[1]));
            if (!props.apiKey().equals(claims.path("iss").asString(null))) {
                return false;
            }
            if (!claims.path("exp").isNumber() || claims.path("exp").asLong() <= Instant.now().getEpochSecond()) {
                return false;
            }
            if (claims.path("nbf").isNumber() && claims.path("nbf").asLong() > Instant.now().getEpochSecond() + 60) {
                return false;
            }
            String hash = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(body));
            return MessageDigest.isEqual(hash.getBytes(StandardCharsets.UTF_8),
                    claims.path("sha256").asString("").getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return false;
        }
    }

    private String sign(String input) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(props.apiSecret().getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return B64.encodeToString(mac.doFinal(input.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("无法签名", e);
        }
    }
}
