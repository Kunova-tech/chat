package app.chat.file.internal;

import app.chat.file.FileTooLargeException;
import app.chat.file.internal.DriveRepository.ItemRow;
import app.chat.file.internal.DriveService.ItemView;
import app.chat.file.internal.DriveService.Role;
import app.chat.file.internal.DriveService.Space;
import app.chat.file.internal.DriveVersionRepository.VersionRow;
import app.chat.identity.UserDirectory;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 版本历史（ADR-0029）。同一个文件再传一次就是新的一版：原来那一版搬进 drive_versions，文件的 id、名字、分享、评论都不变。
 * 最多留 20 版（连现在这一版），被换下来的旧版本 90 天后自动删；旧版本占空间（个人网盘算主人的，频道文件算团队的）。
 * 恢复旧版本 = 把那一版复制一份当成新的一版，原来的都还在。能编辑的人才能传新版本、恢复；能看的人都能看、下载旧版本。
 */
@Service
class DriveVersions {

    private static final Logger log = LoggerFactory.getLogger(DriveVersions.class);

    /** 连现在这一版一共留几版 */
    static final int KEEP = 20;
    static final Duration KEEP_FOR = Duration.ofDays(90);
    static final int MAX_NOTE = 200;

    /** 一版：current 是现在这一版（id 为空），restoredFrom 是从第几版恢复来的 */
    record VersionView(UUID id, int number, boolean current, UUID by, String byName, Instant at, String note,
                       Integer restoredFrom, long size, String mimeType, Instant expiresAt) {
    }

    /** 一个文件的版本历史：新的在前；bytes 是所有版本加起来多大；canEdit 能不能传新版本、恢复 */
    record History(UUID itemId, String name, int current, List<VersionView> versions, long bytes, boolean canEdit,
                   int keep, int keepDays) {
    }

    private final DriveService service;
    private final DriveRepository drive;
    private final DriveVersionRepository versions;
    private final AttachmentService attachments;
    private final DriveNotices notices;
    private final UserDirectory directory;
    private final RateLimiter limiter;
    private final VideoPlays plays;

    DriveVersions(DriveService service, DriveRepository drive, DriveVersionRepository versions,
                  AttachmentService attachments, DriveNotices notices, UserDirectory directory, RateLimiter limiter,
                  VideoPlays plays) {
        this.service = service;
        this.drive = drive;
        this.versions = versions;
        this.attachments = attachments;
        this.notices = notices;
        this.directory = directory;
        this.limiter = limiter;
        this.plays = plays;
    }

    @Transactional(readOnly = true)
    History history(UUID userId, UUID itemId) {
        var row = fileRow(itemId, userId);
        var role = service.roleOf(itemId, userId);
        var old = versions.list(itemId);
        var ids = new ArrayList<UUID>();
        ids.add(row.versionBy());
        old.forEach(v -> ids.add(v.createdBy()));
        var people = directory.findAll(ids.stream().filter(Objects::nonNull).distinct().toList());
        var list = new ArrayList<VersionView>();
        list.add(new VersionView(null, row.version(), true, row.versionBy(), name(people, row.versionBy()),
            row.versionAt() == null ? row.createdAt() : row.versionAt(), row.versionNote(), row.restoredFrom(),
            row.size(), row.mimeType(), null));
        long bytes = row.size();
        for (var v : old) {
            list.add(new VersionView(v.id(), v.number(), false, v.createdBy(), name(people, v.createdBy()), v.createdAt(),
                v.note(), v.restoredFrom(), v.size(), v.mimeType(), v.replacedAt().plus(KEEP_FOR)));
            bytes += v.size();
        }
        return new History(itemId, row.name(), row.version(), list, bytes, role != Role.VIEWER, KEEP,
            (int) KEEP_FOR.toDays());
    }

    /**
     * 传新的一版。要能编辑；文件夹 400；新版本要和原来是同一种文件（扩展名一样），不然 400 drive_version_type；
     * 空间不够 409 drive_full / drive_team_full（旧的那一版还留着，所以要放得下整个新文件）
     */
    @Transactional
    ItemView upload(UUID userId, UUID itemId, Incoming file, String note) {
        var row = fileRow(itemId, userId);
        service.requireRole(itemId, userId, Role.EDITOR);
        var clean = note(note);
        long wait = limiter.acquire("drive-upload:" + userId, DriveService.UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        if (file.size() > DriveService.MAX_FILE_BYTES) {
            throw tooLarge();
        }
        if (!DocumentPreviews.extension(row.name()).equals(DocumentPreviews.extension(file.originalName()))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "drive_version_type",
                "A new version has to be the same kind of file");
        }
        var space = Space.of(row);
        service.checkRoom(space, file.size());
        AttachmentService.Stored stored;
        try {
            stored = attachments.store(file, null);
        } catch (FileTooLargeException e) {
            throw tooLarge();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        try {
            service.claimRoom(space, stored.size());
            var view = replace(itemId, userId, stored, clean, null);
            file.recorded();
            return view;
        } catch (RuntimeException e) {
            attachments.deleteQuietly(stored.key(), stored.thumbKey());
            throw e;
        }
    }

    /** 恢复成某一个旧版本：复制那一版当成新的一版（说明为空，记下恢复自第几版） */
    @Transactional
    ItemView restore(UUID userId, UUID itemId, UUID versionId) {
        fileRow(itemId, userId);
        service.requireRole(itemId, userId, Role.EDITOR);
        var version = versions.find(itemId, versionId).orElseThrow(DriveVersions::versionNotFound);
        var row = drive.find(itemId).orElseThrow(DriveService::notFound);
        service.checkRoom(Space.of(row), version.size());
        var created = new ArrayList<String>();
        try {
            var key = attachments.copyFile(version.objectKey(), created);
            var thumb = version.thumbKey() == null ? null : attachments.copyFile(version.thumbKey(), created);
            var content = new AttachmentService.Stored(key, thumb, row.name(), version.mimeType(), version.size(),
                version.width(), version.height(), null, null, null);
            service.claimRoom(Space.of(row), version.size());
            return replace(itemId, userId, content, null, version.number());
        } catch (IOException e) {
            created.forEach(k -> attachments.deleteQuietly(k, null));
            throw new UncheckedIOException(e);
        } catch (RuntimeException e) {
            created.forEach(k -> attachments.deleteQuietly(k, null));
            throw e;
        }
    }

    /** 某一个旧版本的内容（下载、看） */
    @Transactional(readOnly = true)
    DriveService.Content content(UUID userId, UUID itemId, UUID versionId) {
        var row = fileRow(itemId, userId);
        var version = versions.find(itemId, versionId).orElseThrow(DriveVersions::versionNotFound);
        return new DriveService.Content(asRow(row, version), version.objectKey(), version.mimeType());
    }

    /** 被换下来超过 90 天的旧版本：每小时删一批 */
    @Scheduled(fixedDelay = 60 * 60 * 1000, initialDelay = 5 * 60 * 1000)
    @Transactional
    void purgeExpired() {
        var expired = versions.expired(Instant.now().minus(KEEP_FOR), 500);
        if (!expired.isEmpty()) {
            drop(expired);
            log.info("drive.versions_expired count={}", expired.size());
        }
    }

    // ---- 内部 ----

    /** 锁住这一项，现在这一版搬进旧版本，换上 content；多出来的旧版本删掉；频道里的说一声 */
    private ItemView replace(UUID itemId, UUID userId, AttachmentService.Stored content, String note,
                             Integer restoredFrom) {
        versions.lock(itemId);
        var row = drive.find(itemId).orElseThrow(DriveService::notFound);
        if (row.deletedAt() != null) {
            throw DriveService.notFound();
        }
        int next = row.version() + 1;
        // 视频的播放版只对现在这一版：旧的删掉，新的是视频就重新排队（旧版本看的是原片）
        var oldPlay = drive.play(itemId);
        versions.archive(row);
        versions.replace(itemId, content, next, note, restoredFrom, userId, row.size());
        if (oldPlay.key() != null) {
            attachments.deleteAfterCommit(List.of(oldPlay.key()));
        }
        if (content.mimeType().startsWith("video/")) {
            plays.queue(VideoPlays.Kind.DRIVE, itemId);
        }
        drop(versions.beyond(itemId, KEEP - 1));
        var updated = drive.find(itemId).orElseThrow();
        notices.newVersion(updated, content.mimeType(), next, note, userId);
        log.info("drive.new_version id={} version={} size={}", itemId, next, content.size());
        return DriveService.view(updated, 0, List.of());
    }

    private void drop(List<VersionRow> rows) {
        if (rows.isEmpty()) {
            return;
        }
        var keys = new ArrayList<String>();
        for (var v : rows) {
            keys.add(v.objectKey());
            if (v.thumbKey() != null) {
                keys.add(v.thumbKey());
            }
            if (v.previewKey() != null) {
                keys.add(v.previewKey());
            }
        }
        versions.delete(rows);
        attachments.deleteAfterCommit(keys);
    }

    private ItemRow fileRow(UUID itemId, UUID userId) {
        var row = service.visibleRow(itemId, userId);
        if (row.folder()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "drive_folder", "Folders don't have versions");
        }
        return row;
    }

    /** 把旧版本当成一项（名字用现在的，内容、类型、大小用那一版的），给预览、下载用 */
    static ItemRow asRow(ItemRow row, VersionRow v) {
        return new ItemRow(row.id(), row.ownerId(), row.parentId(), false, row.name(), v.objectKey(), v.thumbKey(),
            v.mimeType(), v.size(), v.width(), v.height(), row.createdBy(), v.createdBy(), row.createdAt(),
            v.createdAt(), row.deletedAt(), row.channelId(), v.previewKey(), v.number(), v.note(), v.createdBy(),
            v.createdAt(), v.restoredFrom(), 0);
    }

    private static String note(String note) {
        if (note == null || note.isBlank()) {
            return null;
        }
        var clean = note.strip().replaceAll("\\s+", " ");
        if (clean.codePointCount(0, clean.length()) > MAX_NOTE) {
            throw ApiException.invalidField("note", "too_long", "Keep the note under 200 characters");
        }
        return clean;
    }

    private static String name(Map<UUID, app.chat.identity.UserSummary> people, UUID id) {
        var person = id == null ? null : people.get(id);
        return person == null ? null : person.displayName();
    }

    static ApiException versionNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "drive_version_not_found", "That version is gone");
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "Files can be at most 2 GB");
    }
}
