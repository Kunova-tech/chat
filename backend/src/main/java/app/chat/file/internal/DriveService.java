package app.chat.file.internal;

import app.chat.file.DriveEvents;
import app.chat.file.DriveLookup;
import app.chat.file.FileTooLargeException;
import app.chat.file.internal.DriveRepository.ItemRow;
import app.chat.file.internal.DriveRepository.Named;
import app.chat.file.internal.DriveRepository.ShareRow;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserEvents.CompanyDeleting;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
import app.chat.team.TeamMembership;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.unit.DataSize;
import org.springframework.web.multipart.MultipartFile;

/**
 * 个人网盘（ADR-0027）。每人一棵自己的文件夹树，空间算在树的主人头上；可以分享给同事、部门、团队，
 * 分享文件夹等于里面的都分享了。权限：主人什么都能做；「可以编辑」能往里传、新建文件夹、改名、删（进主人的回收站）；
 * 「可以查看」只能看和下载。只有主人能分享、移动、恢复、永久删除。
 * 看不到的一律 404（不让人猜 id），看得到但权限不够 403（ADR-0010）。日志只记 id 和大小，不记文件名（ADR-0011）。
 */
@Service
class DriveService implements DriveLookup {

    private static final Logger log = LoggerFactory.getLogger(DriveService.class);

    static final Duration TRASH_KEEP = Duration.ofDays(30);
    /** 网盘里单个文件最大 100 MB（和上传请求的上限一样） */
    static final long MAX_FILE_BYTES = AttachmentService.MAX_VIDEO_BYTES;
    /** 每人每小时最多往网盘传几个文件（上传整个文件夹时一个文件算一次） */
    static final int UPLOADS_PER_HOUR = 1000;
    static final int MAX_NAME = 200;
    static final int MAX_SHARES = 50;
    static final int MAX_DEPTH = 20;
    private static final Pattern BAD_NAME = Pattern.compile("[\\p{Cntrl}\\u202A-\\u202E\\u2066-\\u2069/\\\\]");

    enum Role {
        VIEWER, EDITOR, OWNER;

        String json() {
            return name().toLowerCase(java.util.Locale.ROOT);
        }
    }

    record ShareView(String type, UUID id, String name, String role, String avatarUrl) {
    }

    record ItemView(UUID id, String name, boolean folder, UUID parentId, String mimeType, long size, Integer width,
                    Integer height, boolean image, boolean thumbnail, int childCount, UUID ownerId, UUID createdBy,
                    UUID updatedBy, Instant createdAt, Instant updatedAt, List<ShareView> shares) {
    }

    /** 打开的文件夹：path 从我能看到的最上层到它自己（我的最上层是空的）；role 是我对它的权限 */
    record FolderView(UUID id, String name, UUID ownerId, String role, List<Named> path, List<ShareView> shares,
                      boolean sharedAbove, List<ItemView> items) {
    }

    record TrashView(ItemView item, String location, List<Named> path, long bytes, int descendants, Instant deletedAt,
                     Instant expiresAt) {
    }

    record SharedView(ItemView item, String role, UUID sharedBy, String sharedByName, Instant sharedAt) {
    }

    record Usage(long used, long trash, long quota) {
    }

    record ShareEntry(String type, UUID id, String role) {
    }

    record Targets(List<ShareView> people, List<ShareView> departments, List<ShareView> teams) {
    }

    private final DriveRepository drive;
    private final AttachmentService attachments;
    private final UserDirectory directory;
    private final TeamMembership teams;
    private final RateLimiter limiter;
    private final ApplicationEventPublisher events;
    private final long defaultQuota;

    DriveService(DriveRepository drive, AttachmentService attachments, UserDirectory directory, TeamMembership teams,
                 RateLimiter limiter, ApplicationEventPublisher events,
                 @Value("${chat.drive.default-quota:5GB}") DataSize defaultQuota) {
        this.drive = drive;
        this.attachments = attachments;
        this.directory = directory;
        this.teams = teams;
        this.limiter = limiter;
        this.events = events;
        this.defaultQuota = defaultQuota.toBytes();
    }

    // ---- 看 ----

    /** 打开一个文件夹；folderId 为空是我自己的最上层 */
    @Transactional(readOnly = true)
    FolderView folder(UUID userId, UUID folderId) {
        if (folderId == null) {
            var items = drive.children(userId, null);
            return new FolderView(null, null, userId, Role.OWNER.json(), List.of(), List.of(), false,
                views(userId, true, items));
        }
        var row = visibleRow(folderId, userId);
        if (!row.folder()) {
            throw notFound();
        }
        var role = roleOf(folderId, userId);
        boolean owner = role == Role.OWNER;
        var path = drive.path(folderId);
        if (!owner) {
            // 别人分享给我的：路径从分享给我的那一层开始（上面的文件夹我看不到）
            int start = 0;
            while (start < path.size() - 1 && roleOrNull(path.get(start).id(), userId) == null) {
                start++;
            }
            path = path.subList(start, path.size());
        }
        var shares = owner ? shareViews(userId, drive.shares(List.of(folderId))) : List.<ShareView>of();
        boolean sharedAbove = owner && !drive.shares(path.stream().map(Named::id)
            .filter(id -> !id.equals(folderId)).toList()).isEmpty();
        return new FolderView(row.id(), row.name(), row.ownerId(), role.json(), path, shares, sharedAbove,
            views(userId, owner, drive.children(row.ownerId(), folderId)));
    }

    @Transactional(readOnly = true)
    List<SharedView> sharedWithMe(UUID userId) {
        var result = new ArrayList<SharedView>();
        var rows = drive.sharedTo(userId);
        var sharers = directory.findAll(rows.stream().map(DriveRepository.SharedToMe::sharedBy)
            .filter(java.util.Objects::nonNull).distinct().toList());
        for (var s : rows) {
            // 上面的文件夹进了回收站的不列；分享的人和我不在一家公司了（不该发生）也不列
            var access = drive.access(s.item().id(), userId).orElse(null);
            if (access == null || access.hidden() || !directory.sameCompany(userId, s.item().ownerId())) {
                continue;
            }
            var sharer = s.sharedBy() == null ? null : sharers.get(s.sharedBy());
            result.add(new SharedView(view(s.item(), s.childCount(), List.of()), access.role() >= 2 ? "editor" : "viewer",
                s.sharedBy(), sharer == null ? null : sharer.displayName(), s.sharedAt()));
        }
        return result;
    }

    @Transactional(readOnly = true)
    List<TrashView> trash(UUID userId) {
        var result = new ArrayList<TrashView>();
        for (var t : drive.trash(userId)) {
            var path = t.originalParentId() == null ? List.<Named>of() : drive.path(t.originalParentId());
            var location = path.isEmpty() ? null : String.join(" › ", path.stream().map(Named::name).toList());
            result.add(new TrashView(view(t.item(), 0, List.of()), location, path, t.bytes(), t.descendants(),
                t.item().deletedAt(), t.item().deletedAt().plus(TRASH_KEEP)));
        }
        return result;
    }

    @Transactional(readOnly = true)
    Usage usage(UUID userId) {
        var used = drive.usage(userId);
        return new Usage(used[0], used[1], quotaOf(userId));
    }

    record Content(ItemRow row, String key, String mimeType) {
    }

    @Transactional(readOnly = true)
    Content content(UUID itemId, UUID userId, boolean thumbnail) {
        var row = visibleRow(itemId, userId);
        if (row.folder()) {
            throw notFound();
        }
        if (!thumbnail) {
            return new Content(row, row.objectKey(), row.mimeType());
        }
        if (row.thumbKey() != null) {
            return new Content(row, row.thumbKey(), row.mimeType().equals("image/png") ? "image/png" : "image/jpeg");
        }
        if (row.image()) {
            return new Content(row, row.objectKey(), row.mimeType());
        }
        throw notFound();
    }

    InputStream open(String key) throws IOException {
        return attachments.open(key);
    }

    // ---- 改 ----

    @Transactional
    ItemView createFolder(UUID userId, UUID parentId, String name) {
        var owner = writableFolderOwner(parentId, userId);
        var clean = folderName(name);
        if (drive.nameTaken(owner, parentId, clean, null)) {
            throw nameTaken();
        }
        checkDepth(parentId, 1);
        var row = newFolder(owner, parentId, clean, userId);
        return view(row, 0, List.of());
    }

    /**
     * 上传一个文件到 parentId（为空是我的最上层）。path 是上传整个文件夹时文件的相对路径（「设计稿/图标/a.png」），
     * 里面的文件夹没有就建。重名的文件自动改成「名字 (1).扩展名」。空间不够 409 drive_full
     */
    @Transactional
    ItemView upload(UUID userId, UUID parentId, String path, MultipartFile file) {
        var owner = writableFolderOwner(parentId, userId);
        long wait = limiter.acquire("drive-upload:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        if (file.getSize() > MAX_FILE_BYTES) {
            throw tooLarge();
        }
        checkRoom(owner, file.getSize());
        var folders = folderSegments(path);
        checkDepth(parentId, folders.size());
        AttachmentService.Stored stored;
        try {
            stored = attachments.store(file, null, mime -> MAX_FILE_BYTES);
        } catch (FileTooLargeException e) {
            throw tooLarge();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        try {
            // 存下来以后才知道准确大小，再看一次空间
            checkRoom(owner, stored.size());
            var parent = parentId;
            for (var segment : folders) {
                parent = ensureFolder(owner, parent, segment, userId);
            }
            var row = new ItemRow(UUID.randomUUID(), owner, parent, false, uniqueName(owner, parent, stored.name()),
                stored.key(), stored.thumbKey(), stored.mimeType(), stored.size(), stored.width(), stored.height(),
                userId, userId, Instant.now(), Instant.now(), null);
            drive.insert(row);
            log.info("drive.uploaded id={} size={}", row.id(), row.size());
            return view(row, 0, List.of());
        } catch (RuntimeException e) {
            attachments.deleteQuietly(stored.key(), stored.thumbKey());
            throw e;
        }
    }

    /** 聊天里的一个附件存一份到我的网盘（parentId 为空放最上层） */
    @Transactional
    ItemView saveAttachment(UUID userId, UUID attachmentId, UUID parentId) {
        var source = attachments.readable(attachmentId, userId);
        var owner = writableFolderOwner(parentId, userId);
        checkRoom(owner, source.size());
        var created = new ArrayList<String>();
        try {
            var key = attachments.copyFile(source.objectKey(), created);
            var thumbKey = source.thumbKey() == null ? null : attachments.copyFile(source.thumbKey(), created);
            var row = new ItemRow(UUID.randomUUID(), owner, parentId, false,
                uniqueName(owner, parentId, source.fileName()), key, thumbKey, source.mimeType(), source.size(),
                source.width(), source.height(), userId, userId, Instant.now(), Instant.now(), null);
            drive.insert(row);
            log.info("drive.saved_attachment id={} size={}", row.id(), row.size());
            return view(row, 0, List.of());
        } catch (IOException e) {
            created.forEach(k -> attachments.deleteQuietly(k, null));
            throw new UncheckedIOException(e);
        } catch (RuntimeException e) {
            created.forEach(k -> attachments.deleteQuietly(k, null));
            throw e;
        }
    }

    /** 网盘里的文件复制成这个会话里还没发出去的附件，前端再带着它发消息 */
    @Transactional
    AttachmentService.Upload toConversation(UUID userId, UUID itemId, UUID conversationId) {
        var row = visibleRow(itemId, userId);
        if (row.folder()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "drive_folder", "Folders can't be sent to a chat");
        }
        return attachments.copyIn(conversationId, userId, row);
    }

    @Transactional
    ItemView rename(UUID userId, UUID itemId, String name) {
        var row = visibleRow(itemId, userId);
        requireRole(itemId, userId, Role.EDITOR);
        var clean = row.folder() ? folderName(name) : fileName(name);
        if (drive.nameTaken(row.ownerId(), row.parentId(), clean, row.id())) {
            throw nameTaken();
        }
        drive.rename(itemId, clean, userId);
        return view(drive.find(itemId).orElseThrow(), 0, List.of());
    }

    /** 移动到我自己的另一个文件夹（parentId 为空是最上层）。只有主人能移动 */
    @Transactional
    ItemView move(UUID userId, UUID itemId, UUID parentId) {
        var row = visibleRow(itemId, userId);
        requireRole(itemId, userId, Role.OWNER);
        if (parentId != null) {
            var target = visibleRow(parentId, userId);
            if (!target.folder() || !target.ownerId().equals(userId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "drive_bad_target", "Move into one of your own folders");
            }
            if (drive.isWithin(parentId, itemId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "drive_bad_target", "A folder can't go inside itself");
            }
        }
        if (java.util.Objects.equals(row.parentId(), parentId)) {
            return view(row, 0, List.of());
        }
        if (drive.nameTaken(userId, parentId, row.name(), row.id())) {
            throw nameTaken();
        }
        drive.move(itemId, parentId, row.name(), userId);
        return view(drive.find(itemId).orElseThrow(), 0, List.of());
    }

    /** 删掉：进主人的回收站（编辑者删的也进主人的） */
    @Transactional
    void delete(UUID userId, UUID itemId) {
        visibleRow(itemId, userId);
        requireRole(itemId, userId, Role.EDITOR);
        drive.moveToTrash(itemId);
        log.info("drive.trashed id={}", itemId);
    }

    @Transactional
    ItemView restore(UUID userId, UUID itemId) {
        var row = trashedRow(itemId, userId);
        // 原来的文件夹不在了（或者也在回收站里）就放回最上层
        UUID parent = row.parentId();
        if (parent != null) {
            var access = drive.access(parent, userId).orElse(null);
            if (access == null || access.hidden()) {
                parent = null;
            }
        }
        drive.restore(itemId, parent, uniqueName(userId, parent, row.name()));
        log.info("drive.restored id={}", itemId);
        return view(drive.find(itemId).orElseThrow(), 0, List.of());
    }

    @Transactional
    void purge(UUID userId, UUID itemId) {
        trashedRow(itemId, userId);
        purge(List.of(itemId));
    }

    @Transactional
    int emptyTrash(UUID userId) {
        var ids = drive.trashedIds(userId);
        purge(ids);
        return ids.size();
    }

    /** 在回收站里放满 30 天的自动永久删除，每小时看一次 */
    @Scheduled(initialDelayString = "PT15M", fixedDelayString = "PT1H")
    @Transactional
    void purgeExpired() {
        var ids = drive.expired(Instant.now().minus(TRASH_KEEP), 500);
        if (!ids.isEmpty()) {
            purge(ids);
            log.info("drive.trash_expired items={}", ids.size());
        }
    }

    /** 删公司前（同一个事务里，账号还在）记下这些人网盘里的文件；行跟着账号级联删掉 */
    @EventListener
    void on(CompanyDeleting event) {
        attachments.deleteAfterCommit(drive.keysForOwners(event.userIds()));
    }

    // ---- 分享 ----

    @Transactional(readOnly = true)
    List<ShareView> shares(UUID userId, UUID itemId) {
        visibleRow(itemId, userId);
        requireRole(itemId, userId, Role.OWNER);
        return shareViews(userId, drive.shares(List.of(itemId)));
    }

    /**
     * 换成这些分享（只有主人能改）。只能分享给同一家公司的在职同事、公司里的部门、自己在的团队。
     * notify 时给这次新加进来的人记一条动态
     */
    @Transactional
    List<ShareView> share(UUID userId, UUID itemId, List<ShareEntry> entries, boolean notify) {
        visibleRow(itemId, userId);
        requireRole(itemId, userId, Role.OWNER);
        if (entries.size() > MAX_SHARES) {
            throw ApiException.invalidField("entries", "too_many", "At most " + MAX_SHARES + " people or groups");
        }
        var clean = new LinkedHashMap<String, ShareRow>();
        var people = new HashSet<UUID>();
        var departments = new HashSet<UUID>();
        var groups = new HashSet<UUID>();
        for (var e : entries) {
            if (e == null || e.id() == null || e.type() == null || e.role() == null
                || !Set.of("viewer", "editor").contains(e.role())) {
                throw invalidShare();
            }
            switch (e.type()) {
                case "user" -> people.add(e.id());
                case "department" -> departments.add(e.id());
                case "team" -> groups.add(e.id());
                default -> throw invalidShare();
            }
            clean.put(e.type() + ":" + e.id(), new ShareRow(itemId, e.type(), e.id(), e.role(), userId, null));
        }
        people.remove(userId);
        clean.remove("user:" + userId);
        if (!directory.colleaguesAmong(userId, people).containsAll(people)
            || !drive.departmentNames(userId, departments).keySet().containsAll(departments)
            || !groups.stream().allMatch(t -> drive.isTeamMember(t, userId))) {
            throw invalidShare();
        }
        var before = drive.shares(List.of(itemId)).stream().map(s -> s.type() + ":" + s.principalId())
            .collect(java.util.stream.Collectors.toSet());
        drive.replaceShares(itemId, List.copyOf(clean.values()), userId);
        log.info("drive.shared id={} entries={}", itemId, clean.size());
        if (notify) {
            var added = clean.values().stream().filter(s -> !before.contains(s.type() + ":" + s.principalId())).toList();
            var recipients = new LinkedHashSet<UUID>();
            for (var s : added) {
                switch (s.type()) {
                    case "user" -> recipients.add(s.principalId());
                    case "department" -> recipients.addAll(drive.departmentMembers(s.principalId()));
                    default -> recipients.addAll(teams.memberIds(s.principalId()));
                }
            }
            recipients.remove(userId);
            var colleagues = directory.colleaguesAmong(userId, recipients);
            recipients.retainAll(colleagues);
            if (!recipients.isEmpty()) {
                events.publishEvent(new DriveEvents.Shared(itemId, userId, List.copyOf(recipients)));
            }
        }
        return shareViews(userId, drive.shares(List.of(itemId)));
    }

    /** 分享弹窗里找人：同事、公司里的部门、我在的团队 */
    @Transactional(readOnly = true)
    Targets targets(UUID userId, String query, int limit) {
        var q = query == null ? "" : query.strip();
        var people = directory.searchColleagues(userId, q, limit + 1).stream()
            .filter(p -> !p.id().equals(userId)).limit(limit)
            .map(p -> new ShareView("user", p.id(), p.displayName(), null, p.avatarUrl())).toList();
        var departments = drive.departments(userId, q, limit).stream()
            .map(d -> new ShareView("department", d.id(), d.name(), null, null)).toList();
        var groups = drive.teams(userId, q, limit).stream()
            .map(t -> new ShareView("team", t.id(), t.name(), null, null)).toList();
        return new Targets(people, departments, groups);
    }

    // ---- 空间 ----

    long quotaOf(UUID userId) {
        return drive.quota(userId).orElse(defaultQuota);
    }

    long defaultQuota() {
        return defaultQuota;
    }

    /** 管理员看、调某个员工的空间（只能是自己公司的人）。bytes 为空是改回默认 */
    @Transactional
    Usage setQuota(UUID adminId, UUID userId, Long bytes) {
        requireAdminOf(adminId, userId);
        if (bytes != null && bytes < 0) {
            throw ApiException.invalidField("bytes", "negative", "Quota can't be negative");
        }
        drive.setQuota(userId, bytes);
        log.info("drive.quota_set user={} bytes={}", userId, bytes);
        return usage(userId);
    }

    @Transactional(readOnly = true)
    Usage quotaFor(UUID adminId, UUID userId) {
        requireAdminOf(adminId, userId);
        return usage(userId);
    }

    // ---- DriveLookup ----

    @Override
    @Transactional(readOnly = true)
    public Map<UUID, Item> visible(UUID viewer, Collection<UUID> itemIds) {
        var result = new HashMap<UUID, Item>();
        for (var id : new LinkedHashSet<>(itemIds)) {
            var access = drive.access(id, viewer).orElse(null);
            if (access == null || access.hidden() || (!access.ownerId().equals(viewer) && access.role() == 0)) {
                continue;
            }
            drive.find(id).ifPresent(row -> result.put(id, new Item(id, row.name(), row.folder())));
        }
        return result;
    }

    // ---- 内部 ----

    private void purge(List<UUID> ids) {
        if (ids.isEmpty()) {
            return;
        }
        var keys = drive.keysUnder(ids);
        drive.delete(ids);
        attachments.deleteAfterCommit(keys);
    }

    /** 我能看到的一项（没进回收站、是我的或者分享给我了）；看不到 404 */
    private ItemRow visibleRow(UUID itemId, UUID userId) {
        var access = drive.access(itemId, userId).orElseThrow(DriveService::notFound);
        if (access.hidden() || (!access.ownerId().equals(userId) && access.role() == 0)) {
            throw notFound();
        }
        return drive.find(itemId).orElseThrow(DriveService::notFound);
    }

    /** 我回收站里的一项（删掉的那一项本身，不是它里面的） */
    private ItemRow trashedRow(UUID itemId, UUID userId) {
        var row = drive.find(itemId).orElseThrow(DriveService::notFound);
        if (!row.ownerId().equals(userId) || row.deletedAt() == null) {
            throw notFound();
        }
        return row;
    }

    private Role roleOf(UUID itemId, UUID userId) {
        var role = roleOrNull(itemId, userId);
        if (role == null) {
            throw notFound();
        }
        return role;
    }

    private Role roleOrNull(UUID itemId, UUID userId) {
        var access = drive.access(itemId, userId).orElse(null);
        if (access == null || access.hidden()) {
            return null;
        }
        if (access.ownerId().equals(userId)) {
            return Role.OWNER;
        }
        return switch (access.role()) {
            case 2 -> Role.EDITOR;
            case 1 -> Role.VIEWER;
            default -> null;
        };
    }

    private void requireRole(UUID itemId, UUID userId, Role needed) {
        if (roleOf(itemId, userId).compareTo(needed) < 0) {
            throw new ApiException(HttpStatus.FORBIDDEN, "drive_forbidden", "You can't change this");
        }
    }

    /** 往这个文件夹里放东西：要能编辑；返回这棵树的主人（空间算他的）。parentId 为空是我自己的最上层 */
    private UUID writableFolderOwner(UUID parentId, UUID userId) {
        if (parentId == null) {
            return userId;
        }
        var row = visibleRow(parentId, userId);
        if (!row.folder()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "drive_bad_target", "That is not a folder");
        }
        requireRole(parentId, userId, Role.EDITOR);
        return row.ownerId();
    }

    private void checkRoom(UUID ownerId, long bytes) {
        if (drive.usage(ownerId)[0] + bytes > quotaOf(ownerId)) {
            throw new ApiException(HttpStatus.CONFLICT, "drive_full", "Not enough space left");
        }
    }

    private void checkDepth(UUID parentId, int more) {
        int depth = parentId == null ? 0 : drive.path(parentId).size();
        if (depth + more > MAX_DEPTH) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "drive_too_deep", "Folders can be nested at most 20 deep");
        }
    }

    private UUID ensureFolder(UUID owner, UUID parentId, String name, UUID by) {
        var existing = drive.childFolder(owner, parentId, name);
        if (existing.isPresent()) {
            return existing.get().id();
        }
        if (drive.nameTaken(owner, parentId, name, null)) {
            // 同名的是个文件：文件夹改个名字放
            return newFolder(owner, parentId, uniqueName(owner, parentId, name), by).id();
        }
        try {
            return newFolder(owner, parentId, name, by).id();
        } catch (DuplicateKeyException e) {
            return drive.childFolder(owner, parentId, name).orElseThrow(() -> e).id();
        }
    }

    private ItemRow newFolder(UUID owner, UUID parentId, String name, UUID by) {
        var row = new ItemRow(UUID.randomUUID(), owner, parentId, true, name, null, null, null, 0, null, null, by, by,
            Instant.now(), Instant.now(), null);
        drive.insert(row);
        return row;
    }

    /** 名字被占了就加「 (1)」「 (2)」……，加在扩展名前面 */
    private String uniqueName(UUID owner, UUID parentId, String name) {
        if (!drive.nameTaken(owner, parentId, name, null)) {
            return name;
        }
        int dot = name.lastIndexOf('.');
        var stem = dot > 0 ? name.substring(0, dot) : name;
        var ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i < 10_000; i++) {
            var candidate = stem + " (" + i + ")" + ext;
            if (!drive.nameTaken(owner, parentId, candidate, null)) {
                return candidate;
            }
        }
        throw nameTaken();
    }

    private static List<String> folderSegments(String path) {
        if (path == null || path.isBlank()) {
            return List.of();
        }
        var parts = new ArrayList<>(List.of(path.replace('\\', '/').split("/")));
        parts.removeLast(); // 最后一段是文件名，用上传的文件自己的
        var result = new ArrayList<String>();
        for (var p : parts) {
            if (!p.isBlank() && !p.strip().equals(".") && !p.strip().equals("..")) {
                result.add(folderName(p));
            }
        }
        return result;
    }

    static String folderName(String name) {
        // 斜杠不悄悄去掉，直接说不行（不然「a/b」会变成「ab」）；看不见的控制字符去掉
        var clean = name == null ? "" : BAD_NAME.matcher(name).replaceAll("").strip();
        if (name != null && (name.contains("/") || name.contains("\\"))) {
            clean = "";
        }
        if (clean.isEmpty() || clean.equals(".") || clean.equals("..") || clean.length() > MAX_NAME) {
            throw ApiException.invalidField("name", "invalid", "Names are 1–200 characters without / or \\");
        }
        return clean;
    }

    static String fileName(String name) {
        return folderName(name);
    }

    private List<ItemView> views(UUID viewer, boolean owner, List<DriveRepository.Listed> rows) {
        var shares = owner ? shareViewsByItem(viewer, drive.shares(rows.stream().map(r -> r.item().id()).toList()))
            : Map.<UUID, List<ShareView>>of();
        return rows.stream().map(r -> view(r.item(), r.childCount(), shares.getOrDefault(r.item().id(), List.of())))
            .toList();
    }

    private static ItemView view(ItemRow row, int childCount, List<ShareView> shares) {
        return new ItemView(row.id(), row.name(), row.folder(), row.parentId(), row.mimeType(), row.size(), row.width(),
            row.height(), row.image(), row.thumbKey() != null || row.image(), childCount, row.ownerId(),
            row.createdBy(), row.updatedBy(), row.createdAt(), row.updatedAt(), shares);
    }

    private List<ShareView> shareViews(UUID viewer, List<ShareRow> rows) {
        return shareViewsByItem(viewer, rows).values().stream().flatMap(List::stream).toList();
    }

    private Map<UUID, List<ShareView>> shareViewsByItem(UUID viewer, List<ShareRow> rows) {
        var userIds = rows.stream().filter(r -> r.type().equals("user")).map(ShareRow::principalId).toList();
        var departmentIds = rows.stream().filter(r -> r.type().equals("department")).map(ShareRow::principalId).toList();
        var teamIds = rows.stream().filter(r -> r.type().equals("team")).map(ShareRow::principalId).toList();
        var users = userIds.isEmpty() ? Map.<UUID, app.chat.identity.UserSummary>of() : directory.findAll(userIds);
        var departments = drive.departmentNames(viewer, departmentIds);
        var teamNames = teamIds.isEmpty() ? Map.<UUID, String>of() : teams.names(teamIds);
        var result = new LinkedHashMap<UUID, List<ShareView>>();
        for (var r : rows) {
            ShareView v = switch (r.type()) {
                case "user" -> {
                    var u = users.get(r.principalId());
                    yield u == null ? null : new ShareView("user", u.id(), u.displayName(), r.role(), u.avatarUrl());
                }
                case "department" -> {
                    var d = departments.get(r.principalId());
                    yield d == null ? null : new ShareView("department", d.id(), d.name(), r.role(), null);
                }
                default -> {
                    var name = teamNames.get(r.principalId());
                    yield name == null ? null : new ShareView("team", r.principalId(), name, r.role(), null);
                }
            };
            if (v != null) {
                result.computeIfAbsent(r.itemId(), k -> new ArrayList<>()).add(v);
            }
        }
        return result;
    }

    private void requireAdminOf(UUID adminId, UUID userId) {
        if (!directory.isAdmin(adminId)) {
            throw ApiException.forbidden();
        }
        if (!directory.sameCompany(adminId, userId) || directory.find(userId).isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "user_not_found", "User not found");
        }
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "drive_item_not_found", "File or folder not found");
    }

    private static ApiException nameTaken() {
        return new ApiException(HttpStatus.CONFLICT, "drive_name_taken", "Something with this name is already here");
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "Files can be at most 100 MB");
    }

    private static ApiException invalidShare() {
        return new ApiException(HttpStatus.BAD_REQUEST, "drive_invalid_share",
            "You can share with colleagues, departments in your company and teams you are in");
    }
}
