package app.chat.identity.internal;

import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.NoSuchFileException;
import java.time.Duration;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/**
 * 自己的图片当聊天背景（2026-12）：上传就用上（wallpaper = photo），换成别的背景时图片留着，删掉才没有。
 * 只有自己能看，地址里没有用户 id。文件和头像放在同一个目录（AvatarStorage，文件名前面加「wall-」）。日志只记用户 id 和大小。
 */
@Service
class WallpaperService {

    private static final Logger log = LoggerFactory.getLogger(WallpaperService.class);

    static final int UPLOADS_PER_HOUR = 20;
    /** 存下来的最长边：电脑大屏上铺满也清楚 */
    static final int MAX_SIDE = 2560;

    private final UserRepository users;
    private final AvatarStorage storage;
    private final AvatarService avatars;
    private final RateLimiter limiter;
    private final TransactionTemplate tx;
    private final ApplicationEventPublisher events;

    WallpaperService(UserRepository users, AvatarStorage storage, AvatarService avatars, RateLimiter limiter,
                     TransactionTemplate tx, ApplicationEventPublisher events) {
        this.users = users;
        this.storage = storage;
        this.avatars = avatars;
        this.limiter = limiter;
        this.tx = tx;
        this.events = events;
    }

    /** 图片的地址，带版本号，可以长期缓存。没有图片时返回 null。 */
    static String url(String wallpaperKey) {
        var version = AvatarStorage.version(wallpaperKey);
        return version == null ? null : "/api/me/wallpaper/" + version;
    }

    /** 上传一张并马上用上。太大 413、不是图片 400、一小时太多次 429。 */
    void upload(UUID userId, MultipartFile file) {
        long wait = limiter.acquire("wallpaper:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        var jpeg = PhotoUpload.jpeg(file, MAX_SIDE);
        var key = AvatarStorage.newWallpaperKey(userId);
        try {
            storage.put(key, jpeg);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        try {
            replace(userId, key);
        } catch (RuntimeException e) {
            avatars.discardFile(key);
            throw e;
        }
        log.info("wallpaper.uploaded user={} bytes={}", userId, jpeg.length);
    }

    /** 删掉自己的图片；正用着它就回到没选过（默认那套）。本来就没有也算成功。 */
    void delete(UUID userId) {
        replace(userId, null);
    }

    /** 自己现在的图片；版本不对、没有图片一律 404 wallpaper_not_found。 */
    InputStream open(UUID userId, String version) {
        var key = users.findById(userId).map(UserRow::wallpaperKey).orElse(null);
        if (key == null || !version.equals(AvatarStorage.version(key))) {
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

    private void replace(UUID userId, String key) {
        tx.executeWithoutResult(status -> {
            var old = users.setWallpaperKey(userId, key);
            if (old != null) {
                avatars.discardFile(old);
            }
            if (old != null || key != null) {
                var user = users.findById(userId).orElseThrow();
                events.publishEvent(new ProfileChanged(userId, user.displayName(), user.locale(), user.theme(), user.wallpaper(),
                    url(user.wallpaperKey()), false, AvatarService.url(userId, user.avatarKey()), false, false));
            }
        });
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "wallpaper_not_found", "Wallpaper not found");
    }
}
