package app.chat.team.internal;

import app.chat.identity.AdminAuditLog;
import app.chat.shared.image.Images;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
import app.chat.team.TeamEvents.TeamChanged;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.NoSuchFileException;
import java.time.Duration;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

/**
 * 团队图标（logo）：和团队名一样只有公司管理员能换、能删（ADR-0019）；团队成员和管理员能看，别人 404。
 * 规矩和小群图标一样：只认 JPEG 和 PNG（看文件头），重新编码成 256×256 的 JPEG，不带任何元数据。
 * 换了、删了推 team.updated 给团队里的人，左栏跟着变。日志只记团队 id 和大小。
 */
@Service
class TeamIconService {

    private static final Logger log = LoggerFactory.getLogger(TeamIconService.class);

    /** 上传的文件最大 10 MB */
    static final long MAX_BYTES = 10L * 1024 * 1024;
    /** 每人每小时最多换几次团队图标 */
    static final int UPLOADS_PER_HOUR = 20;
    /** 存下来的图标边长 */
    static final int SIDE = 256;
    private static final Set<String> TYPES = Set.of("image/jpeg", "image/png");

    private final TeamService teams;
    private final TeamRepository rows;
    private final TeamIconStorage storage;
    private final RateLimiter limiter;
    private final ApplicationEventPublisher events;
    private final AdminAuditLog audit;

    TeamIconService(TeamService teams, TeamRepository rows, TeamIconStorage storage, RateLimiter limiter,
                    ApplicationEventPublisher events, AdminAuditLog audit) {
        this.teams = teams;
        this.rows = rows;
        this.storage = storage;
        this.limiter = limiter;
        this.events = events;
        this.audit = audit;
    }

    /**
     * 换团队图标，返回新地址。超过 10 MB：413 file_too_large；不是 JPEG / PNG 或解不开：400 invalid_image；
     * 一小时换太多次：429。
     */
    String upload(UUID teamId, UUID userId, MultipartFile file) {
        teams.requireManager(teamId, userId);
        long wait = limiter.acquire("teamicon:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        var jpeg = reencode(read(file));
        try {
            storage.put(teamId, jpeg);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        audit.recordTeamAction(userId, teamId, null, "team_icon");
        events.publishEvent(new TeamChanged(teamId, rows.memberIds(teamId)));
        log.info("team_icon.uploaded team={} bytes={}", teamId, jpeg.length);
        return storage.url(teamId);
    }

    /** 删掉团队图标，退回名字的首字。本来就没有也算成功。 */
    void delete(UUID teamId, UUID userId) {
        teams.requireManager(teamId, userId);
        boolean had;
        try {
            had = storage.delete(teamId);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        if (had) {
            audit.recordTeamAction(userId, teamId, null, "team_icon_delete");
            events.publishEvent(new TeamChanged(teamId, rows.memberIds(teamId)));
            log.info("team_icon.deleted team={}", teamId);
        }
    }

    /** 打开团队现在的图标。看不到这个团队 404；版本不是现在的、没有图标：404 icon_not_found。 */
    InputStream open(UUID teamId, UUID userId, String version) {
        teams.requireVisible(teamId, userId);
        if (!version.equals(storage.version(teamId))) {
            throw notFound();
        }
        try {
            return storage.open(teamId);
        } catch (NoSuchFileException e) {
            // 刚好同时被删掉了
            throw notFound();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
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
            log.info("team_icon.not_an_image bytes={}", bytes.length);
            throw invalidImage();
        }
    }

    private static ApiException invalidImage() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_image", "The picture must be a JPEG or PNG image");
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "The picture can be at most 10 MB");
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "icon_not_found", "Icon not found");
    }
}
