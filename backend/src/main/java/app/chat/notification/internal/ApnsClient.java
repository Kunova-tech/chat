package app.chat.notification.internal;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * 给苹果 APNs 发推送（iPhone App，ADR-0031），{@link ApnsPushGateway} 和 {@link ApnsVoipGateway} 共用。
 *
 * <p>认证用「令牌」方式：Apple 开发者后台下载的 .p8 密钥签一个 ES256 的 JWT（JDK 自带的算法），40 分钟换一次
 * （苹果要求 20–60 分钟之间：太勤会被拒，超过一小时算过期）。走 HTTP/2，设备是开发版 App（sandbox）的发到苹果的测试服务器。
 *
 * <p>密钥文件、Key ID、Team ID 缺一个就不发（开发时没有苹果账号也能跑）。日志只记状态码和苹果的错误原因，不记 token 和内容（ADR-0011）。
 */
@Component
class ApnsClient {

    private static final Logger log = LoggerFactory.getLogger(ApnsClient.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();
    static final URI PRODUCTION = URI.create("https://api.push.apple.com");
    static final URI SANDBOX = URI.create("https://api.sandbox.push.apple.com");
    /** 苹果要求 20–60 分钟换一次 */
    static final Duration TOKEN_LIFETIME = Duration.ofMinutes(40);
    /** 苹果的设备 token 是十六进制；它要放进地址里，别的字符一律不发 */
    private static final Pattern DEVICE_TOKEN = Pattern.compile("^[0-9a-fA-F]{32,200}$");
    /** apns-collapse-id 最多 64 字节 */
    private static final int MAX_COLLAPSE_ID = 64;

    /**
     * 一次发送。
     *
     * @param pushType   apns-push-type：alert（弹通知）、background（静默）、voip（来电）
     * @param topic      apns-topic：App 的 Bundle ID，VoIP 推送后面加 .voip
     * @param priority   apns-priority：10 马上送，5 看手机电量（静默推送只能用 5）
     * @param collapseId apns-collapse-id：同一个 id 的通知只留最新一条，null 不带
     * @param expiration apns-expiration：0 是送不到就算了（来电），null 不带（苹果默认会存一阵子再送）
     * @param body       推送内容（JSON）
     */
    record Request(String pushType, String topic, int priority, String collapseId, Long expiration, Map<String, Object> body) {
    }

    private final PrivateKey key;
    private final String keyId;
    private final String teamId;
    private final String topic;
    private final URI production;
    private final URI sandbox;
    private final Clock clock;
    private final HttpClient http = HttpClient.newBuilder()
        .version(HttpClient.Version.HTTP_2)
        .connectTimeout(Duration.ofSeconds(10))
        .build();

    private String jwt;
    private Instant jwtIssuedAt = Instant.EPOCH;

    @Autowired
    ApnsClient(@Value("${chat.push.apns.key-file}") String keyFile, @Value("${chat.push.apns.key-id}") String keyId,
               @Value("${chat.push.apns.team-id}") String teamId, @Value("${chat.push.apns.topic}") String topic) {
        this(keyFile == null || keyFile.isBlank() ? null : Path.of(keyFile.strip()), keyId, teamId, topic, PRODUCTION, SANDBOX,
            Clock.systemUTC());
    }

    ApnsClient(Path keyFile, String keyId, String teamId, String topic, URI production, URI sandbox, Clock clock) {
        this.keyId = keyId == null ? "" : keyId.strip();
        this.teamId = teamId == null ? "" : teamId.strip();
        this.topic = topic == null ? "" : topic.strip();
        this.production = production;
        this.sandbox = sandbox;
        this.clock = clock;
        this.key = loadKey(keyFile);
        if (key != null && (this.keyId.isEmpty() || this.teamId.isEmpty() || this.topic.isEmpty())) {
            log.info("APNs key ID, team ID or topic not set, iPhone push is off");
        }
    }

    private static PrivateKey loadKey(Path file) {
        if (file == null || !Files.isRegularFile(file)) {
            log.info("APNs key file not found, iPhone push is off");
            return null;
        }
        try {
            var pem = Files.readString(file, StandardCharsets.US_ASCII)
                .replaceAll("-----(BEGIN|END) PRIVATE KEY-----", "")
                .replaceAll("\\s", "");
            var spec = new PKCS8EncodedKeySpec(Base64.getDecoder().decode(pem));
            return KeyFactory.getInstance("EC").generatePrivate(spec);
        } catch (IOException | GeneralSecurityException | IllegalArgumentException e) {
            log.warn("APNs key file can't be used ({}), iPhone push is off", e.getClass().getSimpleName());
            return null;
        }
    }

    boolean configured() {
        return key != null && !keyId.isEmpty() && !teamId.isEmpty() && !topic.isEmpty();
    }

    /** App 的 Bundle ID（普通推送的 apns-topic） */
    String topic() {
        return topic;
    }

    PushGateway.Outcome send(String token, boolean toSandbox, Request request) {
        if (!configured()) {
            return PushGateway.Outcome.FAILED;
        }
        if (token == null || !DEVICE_TOKEN.matcher(token).matches()) {
            log.warn("APNs device token has an unexpected format, not sent");
            return PushGateway.Outcome.FAILED;
        }
        try {
            var builder = HttpRequest.newBuilder((toSandbox ? sandbox : production).resolve("/3/device/" + token))
                .timeout(Duration.ofSeconds(10))
                .header("authorization", "bearer " + jwt())
                .header("apns-push-type", request.pushType())
                .header("apns-topic", request.topic())
                .header("apns-priority", String.valueOf(request.priority()))
                .header("content-type", "application/json");
            if (request.collapseId() != null) {
                builder.header("apns-collapse-id", collapseId(request.collapseId()));
            }
            if (request.expiration() != null) {
                builder.header("apns-expiration", String.valueOf(request.expiration()));
            }
            var body = JSON.writeValueAsBytes(request.body());
            var response = http.send(builder.POST(HttpRequest.BodyPublishers.ofByteArray(body)).build(),
                HttpResponse.BodyHandlers.ofString());
            return outcome(response.statusCode(), response.body());
        } catch (IOException e) {
            log.warn("APNs send failed: {}", e.getClass().getSimpleName());
            return PushGateway.Outcome.FAILED;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return PushGateway.Outcome.FAILED;
        }
    }

    /**
     * 只有苹果明确说这个 token 没了（410，或者原因是 Unregistered）才删设备。BadDeviceToken 多半是 sandbox 标错了
     * （开发版的 token 发到了正式服务器），照 ADR-0021「格式错了不删」只记一笔
     */
    private PushGateway.Outcome outcome(int status, String body) {
        if (status == 200) {
            return PushGateway.Outcome.SENT;
        }
        var reason = reason(body);
        if (status == 410 || "Unregistered".equals(reason)) {
            return PushGateway.Outcome.GONE;
        }
        if (status == 403 && ("ExpiredProviderToken".equals(reason) || "InvalidProviderToken".equals(reason))) {
            // 下次重新签一个
            synchronized (this) {
                jwt = null;
            }
        }
        log.warn("APNs send returned {} {}", status, reason);
        return PushGateway.Outcome.FAILED;
    }

    private static String reason(String body) {
        try {
            return JSON.readTree(body).path("reason").asString("");
        } catch (RuntimeException e) {
            // 不是 JSON：当没有原因
            return "";
        }
    }

    /** 同一个 JWT 用 40 分钟，到点重新签 */
    synchronized String jwt() {
        var now = clock.instant();
        if (jwt == null || !now.isBefore(jwtIssuedAt.plus(TOKEN_LIFETIME))) {
            jwt = sign(now);
            jwtIssuedAt = now;
        }
        return jwt;
    }

    private String sign(Instant now) {
        var header = new LinkedHashMap<String, Object>();
        header.put("alg", "ES256");
        header.put("kid", keyId);
        var claims = new LinkedHashMap<String, Object>();
        claims.put("iss", teamId);
        claims.put("iat", now.getEpochSecond());
        var encoder = Base64.getUrlEncoder().withoutPadding();
        var input = encoder.encodeToString(JSON.writeValueAsBytes(header)) + "."
            + encoder.encodeToString(JSON.writeValueAsBytes(claims));
        try {
            // P1363 格式直接给出 JWT 要的 64 字节 R||S（普通的 SHA256withECDSA 给的是 DER，还要再转）
            var signer = Signature.getInstance("SHA256withECDSAinP1363Format");
            signer.initSign(key);
            signer.update(input.getBytes(StandardCharsets.US_ASCII));
            return input + "." + encoder.encodeToString(signer.sign());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Can't sign the APNs token", e);
        }
    }

    /** 会话 id 是 36 个字符，用不到截断；防的是以后有人传了更长的 key（key 都是英文字母、数字和横线） */
    private static String collapseId(String id) {
        return id.length() <= MAX_COLLAPSE_ID ? id : id.substring(0, MAX_COLLAPSE_ID);
    }
}
