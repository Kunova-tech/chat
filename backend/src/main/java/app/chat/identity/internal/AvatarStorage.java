package app.chat.identity.internal;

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
 * 头像照片存在本机目录里（chat.avatars.root：开发是 backend/data/avatars，正式环境在文件卷里的 avatars 子目录，跟着文件一起备份）。
 * 文件名就是 users.avatar_key：「用户 id-10 位十六进制版本号.jpg」。版本号每次上传都换，地址变了浏览器就会重新拿。
 * 个人资料的封面照片（users.cover_key）也放在这里，文件名前面多一个「cover-」；自己的聊天背景图片（users.wallpaper_key）是「wall-」。
 */
@Component
class AvatarStorage {

    private static final Pattern KEY = Pattern.compile(
        "(cover-|wall-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{10}\\.jpg");
    private static final SecureRandom RANDOM = new SecureRandom();

    private final Path root;

    AvatarStorage(@Value("${chat.avatars.root}") Path root) throws IOException {
        this.root = root.toAbsolutePath().normalize();
        Files.createDirectories(this.root);
    }

    /** 这个人的一个新文件名，版本号随机（5 个字节 = 10 位十六进制）。 */
    static String newKey(UUID userId) {
        var version = new byte[5];
        RANDOM.nextBytes(version);
        return userId + "-" + HexFormat.of().formatHex(version) + ".jpg";
    }

    /**
     * 文件名里的版本号（地址最后一段），比如 3fa85f64-…-2c963f66afa6-0a1b2c3d4e.jpg → 0a1b2c3d4e。
     * 不是 newKey() 生成的格式（数据库里有坏数据）时返回 null，当作没有照片。
     */
    static String version(String key) {
        return key != null && KEY.matcher(key).matches() ? key.substring(key.length() - 14, key.length() - 4) : null;
    }

    /** 封面照片的新文件名：「cover-」加上和头像一样的格式 */
    static String newCoverKey(UUID userId) {
        return "cover-" + newKey(userId);
    }

    /** 聊天背景图片的新文件名：「wall-」加上和头像一样的格式 */
    static String newWallpaperKey(UUID userId) {
        return "wall-" + newKey(userId);
    }

    /** 先写临时文件，写完再改名：写到一半出错不会留下残缺的照片。 */
    void put(String key, byte[] jpeg) throws IOException {
        Path target = resolve(key);
        Path temp = Files.createTempFile(root, ".avatar-", ".tmp");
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

    /** 只接受 newKey() 生成的格式，并确认最终路径还在根目录里，防止 ../ 之类跳出去。 */
    private Path resolve(String key) {
        if (key == null || !KEY.matcher(key).matches()) {
            throw new IllegalArgumentException("Invalid avatar key");
        }
        Path path = root.resolve(key).normalize();
        if (!path.startsWith(root)) {
            throw new IllegalArgumentException("Invalid avatar key");
        }
        return path;
    }
}
