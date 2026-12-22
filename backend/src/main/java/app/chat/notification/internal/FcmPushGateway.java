package app.chat.notification.internal;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * 谷歌 FCM（HTTP v1）。只发 data 消息，通知由安卓外壳自己画（这样能按会话合并、读过后清掉、App 开着时不弹）。
 * 服务账号文件不在时不发（开发时没配 Firebase 也能跑）。日志只记状态码和错误码，不记 token 和内容（ADR-0011）。
 */
@Component
class FcmPushGateway implements NativePushGateway {

    private static final Logger log = LoggerFactory.getLogger(FcmPushGateway.class);
    private static final JsonMapper JSON = JsonMapper.builder().build();
    static final URI SEND_BASE = URI.create("https://fcm.googleapis.com/v1/projects/");

    private final URI sendBase;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final GoogleServiceAccount account;

    @Autowired
    FcmPushGateway(@Value("${chat.push.fcm.credentials-file}") String credentialsFile) {
        this(Path.of(credentialsFile), SEND_BASE);
    }

    FcmPushGateway(Path credentialsFile, URI sendBase) {
        this.sendBase = sendBase;
        this.account = loadAccount(credentialsFile);
    }

    private GoogleServiceAccount loadAccount(Path file) {
        if (!Files.isRegularFile(file)) {
            log.info("FCM service account file not found, Android push via FCM is off");
            return null;
        }
        try {
            return GoogleServiceAccount.load(file, http, Clock.systemUTC());
        } catch (IOException | IllegalArgumentException e) {
            log.warn("FCM service account file can't be used ({}), Android push via FCM is off", e.getMessage());
            return null;
        }
    }

    @Override
    public String provider() {
        return "fcm";
    }

    @Override
    public boolean configured() {
        return account != null;
    }

    @Override
    public PushGateway.Outcome send(String token, NativePushSender.NativePush push) {
        if (account == null) {
            return PushGateway.Outcome.FAILED;
        }
        try {
            var accessToken = account.accessToken();
            if (accessToken == null) {
                log.warn("FCM access token request failed");
                return PushGateway.Outcome.FAILED;
            }
            var android = new LinkedHashMap<String, Object>();
            android.put("priority", push.urgent() ? "HIGH" : "NORMAL");
            if (push.ringing()) {
                // FCM 每台手机同时只留 4 个不同的 collapse_key，多了随便丢：来电不带它，不会被几个会话的消息挤掉。
                // 过了响铃时间还没送到的来电就不要了
                android.put("ttl", NativePushSender.RING_TTL_SECONDS + "s");
            } else {
                android.put("collapse_key", push.collapseKey());
            }
            var message = new LinkedHashMap<String, Object>();
            message.put("token", token);
            message.put("data", push.data());
            message.put("android", android);
            var request = HttpRequest.newBuilder(sendBase.resolve(account.projectId + "/messages:send"))
                .timeout(Duration.ofSeconds(10))
                .header("Authorization", "Bearer " + accessToken)
                .header("Content-Type", "application/json; charset=UTF-8")
                .POST(HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(Map.of("message", message))))
                .build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            return outcome(response.statusCode(), response.body());
        } catch (IOException e) {
            log.warn("FCM send failed: {}", e.getClass().getSimpleName());
            return PushGateway.Outcome.FAILED;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return PushGateway.Outcome.FAILED;
        }
    }

    /** 只有 FCM 明确说 token 没了（UNREGISTERED）才删设备；400 可能是我们自己写错了格式，不删 */
    private static PushGateway.Outcome outcome(int status, String body) {
        if (status >= 200 && status < 300) {
            return PushGateway.Outcome.SENT;
        }
        var errorCode = errorCode(body);
        if (status == 404 || "UNREGISTERED".equals(errorCode)) {
            return PushGateway.Outcome.GONE;
        }
        log.warn("FCM send returned {} {}", status, errorCode);
        return PushGateway.Outcome.FAILED;
    }

    private static String errorCode(String body) {
        try {
            for (var detail : JSON.readTree(body).path("error").path("details")) {
                var code = detail.path("errorCode").asString("");
                if (!code.isEmpty()) {
                    return code;
                }
            }
        } catch (RuntimeException e) {
            // 不是 JSON：当没有错误码
        }
        return "";
    }
}
