package app.chat.identity.internal;

import app.chat.shared.web.ApiException;
import app.chat.shared.image.Images;
import app.chat.shared.ratelimit.RateLimiter;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.NoSuchFileException;
import java.time.Duration;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/**
 * 个人资料页的封面照片（2026-12）：换自己的、删自己的、给同公司的人看。
 * 和头像一样只认 JPEG、PNG（看文件头），按 EXIF 转正、最长边缩到 1600、存成不带元数据的 JPEG；
 * 浏览器那边先裁成 3:1 再传。文件和头像放在同一个目录（AvatarStorage，文件名前面加「cover-」），
 * 换了、删了都是事务提交后才删旧文件。日志只记用户 id 和大小。
 */
@Service
class CoverService {

    private static final Logger log = LoggerFactory.getLogger(CoverService.class);

    static final long MAX_BYTES = 10L * 1024 * 1024;
    static final int UPLOADS_PER_HOUR = 20;
    /** 存下来的最长边 */
    static final int MAX_SIDE = 1600;
    /** 超过这么多像素就隔行隔列读，免得一张图占太多内存 */
    private static final long MAX_DECODE_PIXELS = 24_000_000L;
    private static final Set<String> TYPES = Set.of("image/jpeg", "image/png");
    private static final Pattern VERSION = Pattern.compile("[0-9a-f]{10}");

    private final UserRepository users;
    private final AvatarStorage storage;
    private final RateLimiter limiter;
    private final TransactionTemplate tx;

    CoverService(UserRepository users, AvatarStorage storage, RateLimiter limiter, TransactionTemplate tx) {
        this.users = users;
        this.storage = storage;
        this.limiter = limiter;
        this.tx = tx;
    }

    /** 封面的地址，带版本号，可以长期缓存。没有封面时返回 null。 */
    static String url(UUID userId, String coverKey) {
        var version = AvatarStorage.version(coverKey);
        return version == null ? null : "/api/users/" + userId + "/cover/" + version;
    }

    /** 换自己的封面，返回新地址。超过 10 MB：413 file_too_large；不是 JPEG / PNG 或解不开：400 invalid_image；一小时太多次：429。 */
    String upload(UUID userId, MultipartFile file) {
        long wait = limiter.acquire("cover:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        var jpeg = reencode(read(file));
        var key = AvatarStorage.newCoverKey(userId);
        try {
            storage.put(key, jpeg);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        try {
            tx.executeWithoutResult(status -> replace(userId, key));
        } catch (RuntimeException e) {
            deleteQuietly(key);
            throw e;
        }
        log.info("cover.uploaded user={} bytes={}", userId, jpeg.length);
        return url(userId, key);
    }

    /** 删掉自己的封面，退回默认的紫色。本来就没有也算成功。 */
    void delete(UUID userId) {
        var old = tx.execute(status -> replace(userId, null));
        if (old != null) {
            log.info("cover.deleted user={}", userId);
        }
    }

    /** 打开某人现在的封面：只有同公司的人能看；版本不对、没有封面、格式不对一律 404 cover_not_found。 */
    InputStream open(UUID viewerId, String userId, String version) {
        UUID ownerId;
        try {
            ownerId = UUID.fromString(userId);
        } catch (IllegalArgumentException e) {
            throw notFound();
        }
        if (!VERSION.matcher(version).matches()) {
            throw notFound();
        }
        var owner = users.findById(ownerId).orElseThrow(CoverService::notFound);
        var key = users.coverKeyOf(ownerId);
        if (key == null || !key.startsWith("cover-") || !version.equals(AvatarStorage.version(key))) {
            throw notFound();
        }
        var viewer = users.findById(viewerId).orElseThrow(CoverService::notFound);
        if (!viewer.companyId().equals(owner.companyId())) {
            throw notFound();
        }
        try {
            return storage.open(key);
        } catch (NoSuchFileException e) {
            throw notFound();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private String replace(UUID userId, String key) {
        var old = users.setCoverKey(userId, key);
        if (old != null && !old.equals(key)) {
            if (TransactionSynchronizationManager.isSynchronizationActive()) {
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        deleteQuietly(old);
                    }
                });
            } else {
                deleteQuietly(old);
            }
        }
        return old;
    }

    private void deleteQuietly(String key) {
        try {
            storage.delete(key);
        } catch (IOException | RuntimeException e) {
            log.warn("cover.delete_failed user_file={}", key.length());
        }
    }

    private static byte[] read(MultipartFile file) {
        if (file.getSize() > MAX_BYTES) {
            throw tooLarge();
        }
        byte[] bytes;
        try (InputStream in = file.getInputStream()) {
            bytes = in.readNBytes((int) MAX_BYTES + 1);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        if (bytes.length > MAX_BYTES) {
            throw tooLarge();
        }
        return bytes;
    }

    private static byte[] reencode(byte[] bytes) {
        var mime = Images.sniff(bytes, bytes.length);
        if (mime == null || !TYPES.contains(mime)) {
            throw invalidImage();
        }
        try {
            var size = Images.size(new ByteArrayInputStream(bytes));
            int orientation = mime.equals("image/jpeg") ? Images.exifOrientation(bytes, bytes.length) : 1;
            var jpeg = Images.screenJpeg(new ByteArrayInputStream(bytes), size, orientation, MAX_SIDE, MAX_DECODE_PIXELS);
            if (jpeg == null) {
                // 太大解不开，或者带透明通道（浏览器传来的都是 JPEG，不会走到这里）
                throw invalidImage();
            }
            return jpeg;
        } catch (IOException | RuntimeException e) {
            if (e instanceof ApiException api) {
                throw api;
            }
            log.info("cover.not_an_image bytes={}", bytes.length);
            throw invalidImage();
        }
    }

    private static ApiException invalidImage() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_image", "The cover must be a JPEG or PNG image");
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "The cover can be at most 10 MB");
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "cover_not_found", "Cover not found");
    }
}
