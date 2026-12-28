package app.chat.identity.internal;

import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.shared.image.Images;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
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
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/**
 * 头像照片：上传、自己删、管理员删、给同公司的人看。
 * 服务器只认 JPEG 和 PNG（看文件头，不看扩展名和 Content-Type），重新编码成 256×256 的 JPEG，不带任何元数据（拍摄地点等）。
 * 浏览器那边先裁好正方形、导出 512×512 的 JPEG 再传，所以 WebP 在浏览器里就变成了 JPEG。
 * 换照片、删照片：数据库里的 avatar_key 改好、事务提交后才删旧文件（事务回滚了旧照片还在）。
 * 日志只记用户 id 和大小，不记文件名和照片内容。
 */
@Service
class AvatarService {

    private static final Logger log = LoggerFactory.getLogger(AvatarService.class);

    /** 上传的文件最大 10 MB（浏览器传的是裁好的 512×512 JPEG，远小于这个数） */
    static final long MAX_BYTES = 10L * 1024 * 1024;
    /** 每人每小时最多换几次照片 */
    static final int UPLOADS_PER_HOUR = 20;
    /** 存下来的照片边长 */
    static final int SIDE = 256;
    private static final Set<String> TYPES = Set.of("image/jpeg", "image/png");
    private static final Pattern VERSION = Pattern.compile("[0-9a-f]{10}");

    private final UserRepository users;
    private final AvatarStorage storage;
    private final RateLimiter limiter;
    private final AdminAccess access;
    private final AdminActions actions;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    AvatarService(UserRepository users, AvatarStorage storage, RateLimiter limiter, AdminAccess access,
                  AdminActions actions, ApplicationEventPublisher events, TransactionTemplate tx) {
        this.users = users;
        this.storage = storage;
        this.limiter = limiter;
        this.access = access;
        this.actions = actions;
        this.events = events;
        this.tx = tx;
    }

    /** 照片的地址，带版本号（文件名里那 10 位十六进制），浏览器可以长期缓存。没有照片时返回 null。 */
    static String url(UUID userId, String avatarKey) {
        var version = AvatarStorage.version(avatarKey);
        return version == null ? null : "/api/users/" + userId + "/avatar/" + version;
    }

    /**
     * 换自己的照片，返回新地址。超过 10 MB：413 file_too_large；不是 JPEG / PNG、解不开、像素太多或某一边太长：400 invalid_image；
     * 一小时换太多次：429。成功后同团队的人收到 user.updated，自己的其他设备收到 me.updated。
     */
    String upload(UUID userId, MultipartFile file) {
        long wait = limiter.acquire("avatar:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        var jpeg = reencode(read(file));
        var key = AvatarStorage.newKey(userId);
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
        log.info("avatar.uploaded user={} bytes={}", userId, jpeg.length);
        changed(userId);
        return url(userId, key);
    }

    /** 删掉自己的照片，退回名字缩写。本来就没有照片也算成功。 */
    void delete(UUID userId) {
        var old = tx.execute(status -> replace(userId, null));
        if (old != null) {
            log.info("avatar.deleted user={}", userId);
            changed(userId);
        }
    }

    /**
     * 管理员删掉本公司员工的照片（不合适的照片），记进操作记录 delete_avatar。
     * 别家公司的、等审核的、被拒的：404 employee_not_found。员工本来就没有照片：什么都不做、不记。
     */
    void removeByAdmin(UUID actorId, UUID employeeId) {
        var companyId = access.requireSuperadmin(actorId);
        var removed = tx.execute(status -> {
            var user = users.lockEmployee(companyId, employeeId).orElseThrow(AdminService::employeeNotFound);
            if (user.avatarKey() == null) {
                return false;
            }
            replace(user.id(), null);
            actions.record(companyId, actorId, user.id(), "delete_avatar");
            return true;
        });
        if (Boolean.TRUE.equals(removed)) {
            log.info("avatar.removed_by_admin user={}", employeeId);
            changed(employeeId);
        }
    }

    /**
     * 打开某人现在的照片。只有同公司的人能看；地址里的版本不是现在的、没有照片、写错格式：一律 404 avatar_not_found。
     */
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
        var owner = users.findById(ownerId)
            .filter(u -> version.equals(AvatarStorage.version(u.avatarKey())))
            .orElseThrow(AvatarService::notFound);
        var viewer = users.findById(viewerId).orElseThrow(AvatarService::notFound);
        if (!viewer.companyId().equals(owner.companyId())) {
            throw notFound();
        }
        try {
            return storage.open(owner.avatarKey());
        } catch (NoSuchFileException e) {
            // 刚好同时被换掉或删掉了
            throw notFound();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    // ---- 内部 ----

    /**
     * 在事务里把 avatar_key 换成 key（null 就是删掉），返回原来的 key。原来的文件等事务提交后再删。
     * setAvatarKey 先锁住这一行：同时换两次时，后一个拿到的「原来的」是前一个刚存的，旧文件一个都不漏。
     */
    private String replace(UUID userId, String key) {
        var old = users.setAvatarKey(userId, key);
        if (old != null && !old.equals(key)) {
            deleteAfterCommit(old);
        }
        return old;
    }

    /** 账号被删除时用：照片文件等事务提交后再删（avatar_key 已经在同一个事务里清掉了）。 */
    void discardFile(String key) {
        deleteAfterCommit(key);
    }

    private void deleteAfterCommit(String key) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    deleteQuietly(key);
                }
            });
        } else {
            deleteQuietly(key);
        }
    }

    private void deleteQuietly(String key) {
        try {
            storage.delete(key);
        } catch (IOException | RuntimeException e) {
            log.warn("avatar.delete_failed key={}", key);
        }
    }

    /** 照片换了：同团队的人收到 user.updated，自己的其他设备收到 me.updated（带新地址，删掉了是 null）。 */
    private void changed(UUID userId) {
        var user = users.findById(userId).orElseThrow();
        events.publishEvent(new ProfileChanged(user.id(), user.displayName(), user.locale(), user.theme(), user.wallpaper(),
            WallpaperService.url(user.wallpaperKey()), false,
            url(user.id(), user.avatarKey()), true, false));
    }

    /** 读进内存，最多 10 MB（多一个字节就 413）。 */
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

    /** 认文件头 → 读尺寸 → EXIF 方向 → 转正、取中间的正方形、缩成 256×256 的 JPEG。哪一步不行都是 invalid_image。 */
    private static byte[] reencode(byte[] bytes) {
        var mime = Images.sniff(bytes, bytes.length);
        if (mime == null || !TYPES.contains(mime)) {
            throw invalidImage();
        }
        try {
            var size = Images.size(new ByteArrayInputStream(bytes));
            int orientation = mime.equals("image/jpeg") ? Images.exifOrientation(bytes, bytes.length) : 1;
            return Images.squareJpeg(new ByteArrayInputStream(bytes), size, orientation, SIDE);
        } catch (IOException | RuntimeException e) {
            // 开头像图片、却解不开，或者像素多得离谱、某一边长得离谱（解压炸弹）
            log.info("avatar.not_an_image bytes={}", bytes.length);
            throw invalidImage();
        }
    }

    private static ApiException invalidImage() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_image", "The photo must be a JPEG or PNG image");
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "The photo can be at most 10 MB");
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "avatar_not_found", "Photo not found");
    }
}
