package app.chat.notification.internal;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 用 VAPID 签名、aes128gcm 加密后 POST 到推送地址（RFC 8030 / 8291 / 8292） */
@Component
class HttpPushGateway implements PushGateway {

    private static final Logger log = LoggerFactory.getLogger(HttpPushGateway.class);
    /** 用户一天没开电脑，推送就不要了 */
    private static final int TTL_SECONDS = 24 * 60 * 60;

    private final VapidKeys keys;
    private final String subject;
    private final HttpClient http = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(5))
        .followRedirects(HttpClient.Redirect.NEVER)
        .build();

    HttpPushGateway(VapidKeys keys, @Value("${chat.push.subject}") String subject) {
        this.keys = keys;
        this.subject = subject;
    }

    @Override
    public Outcome send(Target target, Push push) {
        var endpoint = URI.create(target.endpoint());
        var audience = endpoint.getScheme() + "://" + endpoint.getRawAuthority();
        try {
            byte[] body = WebPushCrypto.encrypt(push.payload(), WebPushCrypto.unbase64(target.p256dh()),
                WebPushCrypto.unbase64(target.auth()));
            String jwt = WebPushCrypto.vapidJwt(audience, subject, Instant.now().plusSeconds(12 * 60 * 60).getEpochSecond(),
                keys.privateKey());
            var request = HttpRequest.newBuilder(endpoint)
                .timeout(Duration.ofSeconds(10))
                .header("Authorization", "vapid t=" + jwt + ", k=" + keys.publicKeyText())
                .header("Content-Encoding", "aes128gcm")
                .header("Content-Type", "application/octet-stream")
                .header("TTL", Integer.toString(TTL_SECONDS))
                .header("Urgency", push.urgent() ? "high" : "normal")
                .header("Topic", push.topic())
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build();
            int status = http.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status >= 200 && status < 300) {
                return Outcome.SENT;
            }
            if (status == 404 || status == 410) {
                return Outcome.GONE;
            }
            // 只记推送服务和状态码，不记地址里的订阅 id 和内容（ADR-0011）
            log.warn("Push to {} failed with status {}", endpoint.getHost(), status);
            return Outcome.FAILED;
        } catch (IllegalArgumentException e) {
            // 订阅里的钥匙坏了，再试也不会好
            log.warn("Push subscription for {} has invalid keys", endpoint.getHost());
            return Outcome.GONE;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Outcome.FAILED;
        } catch (Exception e) {
            log.warn("Push to {} failed: {}", endpoint.getHost(), e.getClass().getSimpleName());
            return Outcome.FAILED;
        }
    }
}
