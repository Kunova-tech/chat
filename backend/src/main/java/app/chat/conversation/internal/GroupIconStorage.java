package app.chat.conversation.internal;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 小群图标存在头像目录（chat.avatars.root）的 groups 子目录里，跟着头像一起备份。
 * 文件名就是 conversations.icon_key：「会话 id-10 位十六进制版本号.jpg」，版本号每次上传都换，地址变了浏览器就会重新拿。
 */
@Component
class GroupIconStorage {

    private static final Pattern KEY = Pattern.compile(
        "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{10}\\.jpg");
    private static final SecureRandom RANDOM = new SecureRandom();

    private final Path root;

    GroupIconStorage(@Value("${chat.avatars.root}") Path avatarsRoot) throws IOException {
        this.root = avatarsRoot.resolve("groups").toAbsolutePath().normalize();
        Files.createDirectories(this.root);
    }

    /** 这个群的一个新文件名，版本号随机（5 个字节 = 10 位十六进制）。 */
    static String newKey(UUID conversationId) {
        var version = new byte[5];
        RANDOM.nextBytes(version);
        return conversationId + "-" + HexFormat.of().formatHex(version) + ".jpg";
    }

    /** 文件名里的版本号（地址最后一段）；格式不对（库里有坏数据）时返回 null，当作没有图标。 */
    static String version(String key) {
        return key != null && KEY.matcher(key).matches() ? key.substring(37, 47) : null;
    }

    /** 图标的地址，带版本号，浏览器可以长期缓存。没有图标时返回 null。 */
    static String url(UUID conversationId, String key) {
        var version = version(key);
        return version == null ? null : "/api/chats/" + conversationId + "/icon/" + version;
    }

    /** 先写临时文件，写完再改名：写到一半出错不会留下残缺的图片。 */
    void put(String key, byte[] jpeg) throws IOException {
        Path target = resolve(key);
        Path temp = Files.createTempFile(root, ".icon-", ".tmp");
        try {
            Files.write(temp, jpeg);
            Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    InputStream open(String key) throws IOException {
        return Files.newInputStream(resolve(key));
    }

    /** 文件不在也不报错。 */
    void delete(String key) throws IOException {
        Files.deleteIfExists(resolve(key));
    }

    /** 只接受 newKey() 生成的格式，并确认最终路径还在根目录里。 */
    private Path resolve(String key) {
        if (key == null || !KEY.matcher(key).matches()) {
            throw new IllegalArgumentException("Invalid icon key");
        }
        Path path = root.resolve(key).normalize();
        if (!path.startsWith(root)) {
            throw new IllegalArgumentException("Invalid icon key");
        }
        return path;
    }
}
