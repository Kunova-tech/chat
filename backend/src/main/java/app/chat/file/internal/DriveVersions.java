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
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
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

    /**
     * 一个文件的版本历史：新的在前；bytes 是所有版本加起来多大；canEdit 能不能传新版本、恢复；
     * canEditOnline 能不能在线编辑（ADR-0039：能编辑、是那几种文件、不太大、开了文档服务器）
     */
    record History(UUID itemId, String name, int current, List<VersionView> versions, long bytes, boolean canEdit,
                   boolean canEditOnline, int keep, int keepDays) {
    }

    private final DriveService service;
    private final DriveRepository drive;
    private final DriveVersionRepository versions;
    private final AttachmentService attachments;
    private final DriveNotices notices;
    private final UserDirectory directory;
    private final RateLimiter limiter;
    private final VideoPlays plays;
    private final OfficeProperties office;

    DriveVersions(DriveService service, DriveRepository drive, DriveVersionRepository versions,
                  AttachmentService attachments, DriveNotices notices, UserDirectory directory, RateLimiter limiter,
                  VideoPlays plays, OfficeProperties office) {
        this.service = service;
        this.drive = drive;
        this.versions = versions;
        this.attachments = attachments;
        this.notices = notices;
        this.directory = directory;
        this.limiter = limiter;
        this.plays = plays;
        this.office = office;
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
        return new History(itemId, row.name(), row.version(), list, bytes, role != Role.VIEWER,
            role != Role.VIEWER && editable(row) && office.configured() && row.size() <= DocumentPreviews.MAX_SOURCE_BYTES, KEEP,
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

    static boolean editable(ItemRow row) {
        return AttachmentVersions.EDITABLE.containsKey(DocumentPreviews.extension(row.name()));
    }

    /** 在编辑器里打开的一项。locked 是为什么只能看：viewer 没有编辑权限，full 空间放不下新的一版；能改是 null */
    record Openable(ItemRow row, String locked) {
    }

    /**
     * 在编辑器里打开（ADR-0039）：看不到 404，不是编辑器认得的文件 415。不能改的人也打开，只是不能改。
     * 空间放不下新的一版时也只给看：打开时就说，改完了才说就晚了（存的时候不再拦，见 saveEdited）
     */
    @Transactional(readOnly = true)
    Openable openable(UUID userId, UUID itemId) {
        var row = fileRow(itemId, userId);
        if (!editable(row)) {
            throw new ApiException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "not_editable", "This kind of file can't be edited here");
        }
        if (service.roleOf(itemId, userId) == Role.VIEWER) {
            return new Openable(row, "viewer");
        }
        try {
            service.checkRoom(Space.of(row), row.size());
        } catch (ApiException e) {
            return new Openable(row, "full");
        }
        return new Openable(row, null);
    }

    /** 文档服务器要的那一版：现在的，或者已经换下来的 */
    @Transactional(readOnly = true)
    Optional<ItemRow> atVersion(UUID itemId, int number) {
        return drive.find(itemId).filter(r -> !r.folder()).flatMap(row -> row.version() == number ? Optional.of(row)
            : versions.list(itemId).stream().filter(v -> v.number() == number).findFirst().map(v -> asRow(row, v)));
    }

    /**
     * 编辑器存回来的文件变成新的一版（ADR-0039）。和现在这一版一模一样就不加（回调重发时也走到这里）；已经永久删掉了就丢掉。
     * 改的时候进了回收站也照样存（恢复后还在），空间刚好满了也照样存：别人改了半天的不能丢。editorId 为空是认不出谁改的
     */
    @Transactional
    boolean saveEdited(UUID itemId, UUID editorId, Path file) throws IOException {
        versions.lock(itemId);
        var row = drive.find(itemId).orElse(null);
        if (row == null || row.folder()) {
            return false;
        }
        long size = Files.size(file);
        if (size == row.size() && attachments.sameContent(row.objectKey(), file)) {
            return false;
        }
        var key = attachments.storeFile(file, DocumentPreviews.MAX_PDF_BYTES);
        try {
            put(row, editorId, new AttachmentService.Stored(key, null, row.name(), row.mimeType(), size, null, null, null,
                null, null), null, null);
        } catch (RuntimeException e) {
            attachments.deleteQuietly(key, null);
            throw e;
        }
        return true;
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
        put(row, userId, content, note, restoredFrom);
        return service.shown(userId, itemId);
    }

    /** row 已经锁住 */
    private void put(ItemRow row, UUID userId, AttachmentService.Stored content, String note, Integer restoredFrom) {
        var itemId = row.id();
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
        if (userId != null && updated.deletedAt() == null) {
            notices.newVersion(updated, content.mimeType(), next, note, userId);
        }
        log.info("drive.new_version id={} version={} size={}", itemId, next, content.size());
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
