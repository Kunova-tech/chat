package app.chat.notification.internal;

import java.io.IOException;
import java.io.Reader;
import java.io.Writer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.util.Properties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 服务器的 VAPID 密钥对。浏览器订阅时记住公钥，之后只接受用这把私钥签名的推送。
 * 换了密钥所有人的订阅都会失效，所以一旦生成就要一直用同一把。
 *
 * <p>正式环境用环境变量 VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY（base64url）。没设时生成一对存进
 * chat.push.key-file（默认 ./data/vapid.properties，已被 .gitignore 忽略），本地开发重启后还是同一把。
 */
@Component
class VapidKeys {

    private static final Logger log = LoggerFactory.getLogger(VapidKeys.class);

    private final ECPublicKey publicKey;
    private final ECPrivateKey privateKey;
    private final String publicKeyText;

    VapidKeys(@Value("${chat.push.vapid-public-key:}") String publicText,
              @Value("${chat.push.vapid-private-key:}") String privateText,
              @Value("${chat.push.key-file}") Path keyFile) throws IOException {
        if (publicText.isBlank() || privateText.isBlank()) {
            var stored = loadOrCreate(keyFile);
            publicText = stored.getProperty("public");
            privateText = stored.getProperty("private");
        }
        this.publicKey = WebPushCrypto.publicKey(WebPushCrypto.unbase64(publicText));
        this.privateKey = WebPushCrypto.privateKey(WebPushCrypto.unbase64(privateText));
        this.publicKeyText = WebPushCrypto.base64(WebPushCrypto.raw(publicKey));
    }

    /** 给浏览器 pushManager.subscribe 的 applicationServerKey */
    String publicKeyText() {
        return publicKeyText;
    }

    ECPublicKey publicKey() {
        return publicKey;
    }

    ECPrivateKey privateKey() {
        return privateKey;
    }

    private static Properties loadOrCreate(Path file) throws IOException {
        var properties = new Properties();
        if (Files.exists(file)) {
            try (Reader in = Files.newBufferedReader(file)) {
                properties.load(in);
            }
            return properties;
        }
        var pair = WebPushCrypto.generateKeyPair();
        properties.setProperty("public", WebPushCrypto.base64(WebPushCrypto.raw((ECPublicKey) pair.getPublic())));
        properties.setProperty("private", WebPushCrypto.base64(WebPushCrypto.raw((ECPrivateKey) pair.getPrivate())));
        if (file.getParent() != null) {
            Files.createDirectories(file.getParent());
        }
        try (Writer out = Files.newBufferedWriter(file)) {
            properties.store(out, "VAPID keys for browser push. Keep them: changing them breaks every subscription.");
        }
        try {
            Files.setPosixFilePermissions(file, PosixFilePermissions.fromString("rw-------"));
        } catch (UnsupportedOperationException e) {
            // Windows 没有 POSIX 权限
        }
        log.info("Generated VAPID keys in {}", file.toAbsolutePath());
        return properties;
    }
}
