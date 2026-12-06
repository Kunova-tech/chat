package app.chat.notification.internal;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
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
import tools.jackson.databind.json.JsonMapper;

/**
 * 谷歌服务账号（Firebase 控制台下载的 JSON）：用它的私钥签一个 RS256 JWT，换来调用 FCM 的 access token。
 * 用 JDK 自带的 RSA 签名，不引入谷歌的 SDK（和 ADR-0016 一样）。access token 缓存到过期前 5 分钟。
 */
final class GoogleServiceAccount {

    static final String SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Duration LIFETIME = Duration.ofHours(1);
    private static final Duration REFRESH_BEFORE = Duration.ofMinutes(5);

    final String projectId;
    private final String clientEmail;
    private final PrivateKey privateKey;
    private final URI tokenUri;
    private final HttpClient http;
    private final Clock clock;

    private String accessToken;
    private Instant expiresAt = Instant.EPOCH;

    private GoogleServiceAccount(String projectId, String clientEmail, PrivateKey privateKey, URI tokenUri, HttpClient http,
                                 Clock clock) {
        this.projectId = projectId;
        this.clientEmail = clientEmail;
        this.privateKey = privateKey;
        this.tokenUri = tokenUri;
        this.http = http;
        this.clock = clock;
    }

    /** 读服务账号文件；格式不对时抛 IllegalArgumentException（不带文件内容） */
    static GoogleServiceAccount load(Path file, HttpClient http, Clock clock) throws IOException {
        var json = JSON.readTree(Files.readString(file));
        var projectId = json.path("project_id").asString("");
        var clientEmail = json.path("client_email").asString("");
        var pem = json.path("private_key").asString("");
        var tokenUri = json.path("token_uri").asString("https://oauth2.googleapis.com/token");
        if (projectId.isBlank() || clientEmail.isBlank() || pem.isBlank()) {
            throw new IllegalArgumentException("Service account file is missing project_id, client_email or private_key");
        }
        try {
            var der = Base64.getMimeDecoder().decode(pem.replace("-----BEGIN PRIVATE KEY-----", "")
                .replace("-----END PRIVATE KEY-----", ""));
            var key = KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(der));
            return new GoogleServiceAccount(projectId, clientEmail, key, URI.create(tokenUri), http, clock);
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            throw new IllegalArgumentException("Service account private key is invalid");
        }
    }

    /** 现在能用的 access token；拿不到时返回 null（调用方当暂时失败） */
    synchronized String accessToken() throws IOException, InterruptedException {
        var now = clock.instant();
        if (accessToken != null && now.isBefore(expiresAt.minus(REFRESH_BEFORE))) {
            return accessToken;
        }
        var form = "grant_type=" + URLEncoder.encode("urn:ietf:params:oauth:grant-type:jwt-bearer", StandardCharsets.UTF_8)
            + "&assertion=" + URLEncoder.encode(jwt(now), StandardCharsets.UTF_8);
        var request = HttpRequest.newBuilder(tokenUri).timeout(Duration.ofSeconds(10))
            .header("Content-Type", "application/x-www-form-urlencoded")
            .POST(HttpRequest.BodyPublishers.ofString(form)).build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            return null;
        }
        var body = JSON.readTree(response.body());
        accessToken = body.path("access_token").asString(null);
        expiresAt = now.plusSeconds(body.path("expires_in").asLong(LIFETIME.toSeconds()));
        return accessToken;
    }

    String jwt(Instant now) {
        var header = new LinkedHashMap<String, Object>();
        header.put("alg", "RS256");
        header.put("typ", "JWT");
        var claims = new LinkedHashMap<String, Object>();
        claims.put("iss", clientEmail);
        claims.put("scope", SCOPE);
        claims.put("aud", tokenUri.toString());
        claims.put("iat", now.getEpochSecond());
        claims.put("exp", now.plus(LIFETIME).getEpochSecond());
        var b64 = Base64.getUrlEncoder().withoutPadding();
        var unsigned = b64.encodeToString(JSON.writeValueAsBytes(header)) + "." + b64.encodeToString(JSON.writeValueAsBytes(claims));
        try {
            var signer = Signature.getInstance("SHA256withRSA");
            signer.initSign(privateKey);
            signer.update(unsigned.getBytes(StandardCharsets.US_ASCII));
            return unsigned + "." + b64.encodeToString(signer.sign());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Cannot sign service account JWT", e);
        }
    }
}
