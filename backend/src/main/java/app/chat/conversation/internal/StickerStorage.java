package app.chat.conversation.internal;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 贴纸图片存在头像目录（chat.avatars.root）的 stickers 子目录里，跟着头像一起备份。
 * 文件名是随机的 20 位十六进制加 .png（动图是 .gif），内容不会变，地址可以一直缓存。
 * 贴纸删了文件也留着：发出去的贴纸消息还指着它。
 * 小图（{@link StickerViews}）在里面的 views 子目录，叫「原图的名字.panel.webp / .chat.webp」；空文件表示不用做，用原图。
 */
@Component
class StickerStorage {

    private static final Pattern KEY = Pattern.compile("[0-9a-f]{20}\\.(png|gif)");
    private static final SecureRandom RANDOM = new SecureRandom();

    private final Path root;
    private final Path views;

    StickerStorage(@Value("${chat.avatars.root}") Path avatarsRoot) throws IOException {
        this.root = avatarsRoot.resolve("stickers").toAbsolutePath().normalize();
        this.views = this.root.resolve("views");
        Files.createDirectories(this.views);
    }

    static String newKey(boolean gif) {
        var bytes = new byte[10];
        RANDOM.nextBytes(bytes);
        return HexFormat.of().formatHex(bytes) + (gif ? ".gif" : ".png");
    }

    static boolean validKey(String key) {
        return key != null && KEY.matcher(key).matches();
    }

    /** 贴纸图片的地址 */
    static String url(String key) {
        return "/api/stickers/files/" + key;
    }

    /** 先写临时文件，写完再改名：写到一半出错不会留下残缺的图片。 */
    void put(String key, byte[] image) throws IOException {
        Path target = resolve(key);
        Path temp = Files.createTempFile(root, ".sticker-", ".tmp");
        try {
            Files.write(temp, image);
            Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    InputStream open(String key) throws IOException {
        return Files.newInputStream(resolve(key));
    }

    /** 文件不在也不报错。小图一起删 */
    void delete(String key) throws IOException {
        Files.deleteIfExists(resolve(key));
        for (var size : StickerViews.Size.values()) {
            Files.deleteIfExists(view(key, size));
        }
    }

    boolean exists(String key) {
        return Files.exists(resolve(key));
    }

    long size(String key) throws IOException {
        return Files.size(resolve(key));
    }

    /** 给 ffmpeg 读的原图 */
    Path path(String key) {
        return resolve(key);
    }

    // ---- 小图 ----

    /** 写小图用的临时文件，写完交给 {@link #putView} */
    Path temp() throws IOException {
        return Files.createTempFile(views, ".view-", ".tmp");
    }

    void putView(String key, StickerViews.Size size, Path made) throws IOException {
        Files.move(made, view(key, size), StandardCopyOption.ATOMIC_MOVE);
    }

    /** 做过了（空文件也算） */
    boolean hasView(String key, StickerViews.Size size) {
        return Files.exists(view(key, size));
    }

    /** 小图有多大：还没做是 -1，0 是不用做、用原图 */
    long viewSize(String key, StickerViews.Size size) {
        try {
            return Files.size(view(key, size));
        } catch (IOException e) {
            return -1;
        }
    }

    InputStream openView(String key, StickerViews.Size size) throws IOException {
        return Files.newInputStream(view(key, size));
    }

    /** 还缺小图的贴纸 */
    List<String> withoutViews() throws IOException {
        try (var files = Files.list(root)) {
            return files.map(f -> f.getFileName().toString())
                .filter(StickerStorage::validKey)
                .filter(key -> Arrays.stream(StickerViews.Size.values()).anyMatch(size -> !hasView(key, size)))
                .toList();
        }
    }

    private Path view(String key, StickerViews.Size size) {
        resolve(key);
        return views.resolve(key + "." + size.name().toLowerCase(Locale.ROOT) + ".webp");
    }

    /** 只接受 newKey() 生成的格式，并确认最终路径还在根目录里。 */
    private Path resolve(String key) {
        if (!validKey(key)) {
            throw new IllegalArgumentException("Invalid sticker key");
        }
        Path path = root.resolve(key).normalize();
        if (!path.startsWith(root)) {
            throw new IllegalArgumentException("Invalid sticker key");
        }
        return path;
    }
}
