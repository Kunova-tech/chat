package app.chat.notification.internal;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * 华为推送（Push Kit 服务端接口），给没有谷歌服务的华为手机用。
 * 新消息用「通知消息」：华为系统代为显示，App 被杀后台也能到；点开时用 intent 打开 App 并带上站内地址。
 * 已读同步用「透传消息」（只有 data），到不了就算了。没配 app id 时不发。日志只记状态码和返回码（ADR-0011）。
 */
@Component
class HmsPushGateway implements NativePushGateway {

    private static final Logger log = LoggerFactory.getLogger(HmsPushGateway.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();
    static final URI TOKEN_URI = URI.create("https://oauth-login.cloud.huawei.com/oauth2/v3/token");
    static final URI SEND_BASE = URI.create("https://push-api.cloud.huawei.com/v1/");
    /** 外壳 MainActivity 认这个 action（mobile/android/app/src/main/AndroidManifest.xml） */
    static final String OPEN_URL_ACTION = "app.chat.mobile.OPEN_URL";
    private static final String SUCCESS = "80000000";
    /** 「所有 token 都无效」：App 卸载了或者 token 换了 */
    private static final String INVALID_TOKEN = "80300007";
    private static final String TOKEN_EXPIRED = "80200003";

    private final String appId;
    private final String clientSecret;
    private final URI tokenUri;
    private final URI sendBase;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final Clock clock = Clock.systemUTC();

    private String accessToken;
    private Instant expiresAt = Instant.EPOCH;

    @Autowired
    HmsPushGateway(@Value("${chat.push.hms.app-id}") String appId, @Value("${chat.push.hms.client-secret}") String clientSecret) {
        this(appId, clientSecret, TOKEN_URI, SEND_BASE);
    }

    HmsPushGateway(String appId, String clientSecret, URI tokenUri, URI sendBase) {
        this.appId = appId == null ? "" : appId.strip();
        this.clientSecret = clientSecret == null ? "" : clientSecret.strip();
        this.tokenUri = tokenUri;
        this.sendBase = sendBase;
        if (!configured()) {
            log.info("Huawei Push Kit app id or secret not set, Android push via Huawei is off");
        }
    }

    @Override
    public String provider() {
        return "hms";
    }

    @Override
    public boolean configured() {
        return !appId.isEmpty() && !clientSecret.isEmpty();
    }

    @Override
    public PushGateway.Outcome send(String token, NativePushSender.NativePush push) {
        if (!configured()) {
            return PushGateway.Outcome.FAILED;
        }
        try {
            var outcome = sendOnce(token, push);
            if (outcome == null) {
                // access token 过期了：换一个再试一次
                synchronized (this) {
                    accessToken = null;
                }
                outcome = sendOnce(token, push);
            }
            return outcome == null ? PushGateway.Outcome.FAILED : outcome;
        } catch (IOException e) {
            log.warn("Huawei push send failed: {}", e.getClass().getSimpleName());
            return PushGateway.Outcome.FAILED;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return PushGateway.Outcome.FAILED;
        }
    }

    /** null 表示 access token 过期，调用方换 token 重试 */
    private PushGateway.Outcome sendOnce(String token, NativePushSender.NativePush push) throws IOException, InterruptedException {
        var bearer = accessToken();
        if (bearer == null) {
            log.warn("Huawei access token request failed");
            return PushGateway.Outcome.FAILED;
        }
        var request = HttpRequest.newBuilder(sendBase.resolve(appId + "/messages:send"))
            .timeout(Duration.ofSeconds(10))
            .header("Authorization", "Bearer " + bearer)
            .header("Content-Type", "application/json; charset=UTF-8")
            .POST(HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(Map.of("message", message(token, push)))))
            .build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofString());
        var code = code(response.body());
        if (response.statusCode() == 200 && SUCCESS.equals(code)) {
            return PushGateway.Outcome.SENT;
        }
        if (INVALID_TOKEN.equals(code)) {
            return PushGateway.Outcome.GONE;
        }
        if (TOKEN_EXPIRED.equals(code) || response.statusCode() == 401) {
            return null;
        }
        log.warn("Huawei push send returned {} {}", response.statusCode(), code);
        return PushGateway.Outcome.FAILED;
    }

    static Map<String, Object> message(String token, NativePushSender.NativePush push) {
        var android = new LinkedHashMap<String, Object>();
        android.put("urgency", push.urgent() ? "HIGH" : "NORMAL");
        if (push.ringing()) {
            android.put("ttl", NativePushSender.RING_TTL_SECONDS + "s");
        }
        if (push.kind() == NativePushSender.Kind.MESSAGE) {
            var data = push.data();
            var clickAction = new LinkedHashMap<String, Object>();
            clickAction.put("type", 1);
            clickAction.put("intent", "intent:#Intent;action=" + OPEN_URL_ACTION + ";S.url="
                + URLEncoder.encode(data.getOrDefault("url", "/"), StandardCharsets.UTF_8) + ";launchFlags=0x14000000;end");
            var notification = new LinkedHashMap<String, Object>();
            notification.put("title", data.getOrDefault("title", ""));
            notification.put("body", data.getOrDefault("body", ""));
            // 同一个会话的通知用同一个 tag，新的替换旧的
            notification.put("tag", data.getOrDefault("tag", push.collapseKey()));
            // App 开着时不弹（WebSocket 已经在更新页面，和 FCM 那边外壳自己不弹一样）；「发一条测试通知」是在 App 里点的，要弹
            notification.put("foreground_show", "test".equals(data.get("tag")));
            notification.put("click_action", clickAction);
            android.put("notification", notification);
        }
        var message = new LinkedHashMap<String, Object>();
        message.put("data", JSON.writeValueAsString(push.data()));
        message.put("android", android);
        message.put("token", List.of(token));
        return message;
    }

    private synchronized String accessToken() throws IOException, InterruptedException {
        var now = clock.instant();
        if (accessToken != null && now.isBefore(expiresAt.minusSeconds(300))) {
            return accessToken;
        }
        var form = "grant_type=client_credentials&client_id=" + URLEncoder.encode(appId, StandardCharsets.UTF_8)
            + "&client_secret=" + URLEncoder.encode(clientSecret, StandardCharsets.UTF_8);
        var request = HttpRequest.newBuilder(tokenUri).timeout(Duration.ofSeconds(10))
            .header("Content-Type", "application/x-www-form-urlencoded")
            .POST(HttpRequest.BodyPublishers.ofString(form)).build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            return null;
        }
        var body = JSON.readTree(response.body());
        accessToken = body.path("access_token").asString(null);
        expiresAt = now.plusSeconds(body.path("expires_in").asLong(3600));
        return accessToken;
    }

    private static String code(String body) {
        try {
            return JSON.readTree(body).path("code").asString("");
        } catch (RuntimeException e) {
            return "";
        }
    }
}
