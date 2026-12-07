package app.chat.call.internal;

import static org.assertj.core.api.Assertions.assertThat;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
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
import org.junit.jupiter.api.Test;

class LiveKitTokensTests {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();

    private final LiveKitProperties props = new LiveKitProperties("ws://localhost:7880", "devkey", "secret");
    private final LiveKitTokens tokens = new LiveKitTokens(props);

    @Test
    void joinTokenHasRoomGrantAndIdentity() throws Exception {
        UUID user = UUID.randomUUID();
        String jwt = tokens.joinToken("room-1", user, "小明", Duration.ofMinutes(10));

        String[] parts = jwt.split("[.]");
        assertThat(parts).hasSize(3);
        assertThat(parts[2]).isEqualTo(sign(parts[0] + "." + parts[1], "secret"));
        JsonNode payload = JSON.readTree(Base64.getUrlDecoder().decode(parts[1]));
        assertThat(payload.get("iss").asText()).isEqualTo("devkey");
        assertThat(payload.get("sub").asText()).isEqualTo(user.toString());
        assertThat(payload.get("name").asText()).isEqualTo("小明");
        assertThat(payload.get("exp").asLong() - payload.get("nbf").asLong()).isEqualTo(600);
        JsonNode video = payload.get("video");
        assertThat(video.get("room").asText()).isEqualTo("room-1");
        assertThat(video.get("roomJoin").asBoolean()).isTrue();
        assertThat(video.get("canPublish").asBoolean()).isTrue();
        assertThat(video.get("canSubscribe").asBoolean()).isTrue();
        assertThat(video.get("canPublishData").asBoolean()).isTrue();
    }

    @Test
    void webhookWithMatchingBodyHashVerifies() throws Exception {
        byte[] body = "{\"event\":\"room_started\"}".getBytes(StandardCharsets.UTF_8);
        assertThat(tokens.verifyWebhook(webhookJwt("secret", sha(body), future()), body)).isTrue();
    }

    @Test
    void webhookWithTamperedBodyFails() throws Exception {
        byte[] body = "{\"event\":\"room_started\"}".getBytes(StandardCharsets.UTF_8);
        String auth = webhookJwt("secret", sha(body), future());
        assertThat(tokens.verifyWebhook(auth, "{\"event\":\"x\"}".getBytes(StandardCharsets.UTF_8))).isFalse();
    }

    @Test
    void webhookSignedWithOtherSecretFails() throws Exception {
        byte[] body = "{}".getBytes(StandardCharsets.UTF_8);
        assertThat(tokens.verifyWebhook(webhookJwt("other", sha(body), future()), body)).isFalse();
    }

    @Test
    void expiredWebhookFails() throws Exception {
        byte[] body = "{}".getBytes(StandardCharsets.UTF_8);
        long past = Instant.now().minusSeconds(60).getEpochSecond();
        assertThat(tokens.verifyWebhook(webhookJwt("secret", sha(body), past), body)).isFalse();
    }

    @Test
    void garbageHeaderFailsWithoutThrowing() {
        byte[] body = "{}".getBytes(StandardCharsets.UTF_8);
        assertThat(tokens.verifyWebhook(null, body)).isFalse();
        assertThat(tokens.verifyWebhook("", body)).isFalse();
        assertThat(tokens.verifyWebhook("not-a-jwt", body)).isFalse();
        assertThat(tokens.verifyWebhook("a.b.c", body)).isFalse();
    }

    private static long future() {
        return Instant.now().plusSeconds(300).getEpochSecond();
    }

    private static String sha(byte[] body) throws Exception {
        return Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(body));
    }

    private static String webhookJwt(String secret, String sha256, long exp) throws Exception {
        String header = B64.encodeToString("{\"alg\":\"HS256\",\"typ\":\"JWT\"}".getBytes(StandardCharsets.UTF_8));
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", "devkey");
        claims.put("nbf", exp - 600);
        claims.put("exp", exp);
        claims.put("sha256", sha256);
        String payload = B64.encodeToString(JSON.writeValueAsBytes(claims));
        return header + "." + payload + "." + sign(header + "." + payload, secret);
    }

    private static String sign(String input, String secret) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return B64.encodeToString(mac.doFinal(input.getBytes(StandardCharsets.UTF_8)));
    }
}
