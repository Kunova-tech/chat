package app.chat.file.internal;

import app.chat.conversation.ChannelEvents.ChannelDeleted;
import app.chat.conversation.ConversationAccess;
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
import app.chat.team.TeamEvents.TeamDeleted;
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
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.unit.DataSize;

/**
 * 个人网盘（ADR-0027）。每人一棵自己的文件夹树，空间算在树的主人头上；可以分享给同事、部门、团队，
 * 分享文件夹等于里面的都分享了。权限：主人什么都能做；「可以编辑」能往里传、新建文件夹、改名、删（进主人的回收站）；
 * 「可以查看」只能看和下载。只有主人能分享、移动、恢复、永久删除。
 * 看不到的一律 404（不让人猜 id），看得到但权限不够 403（ADR-0010）。日志只记 id 和大小，不记文件名（ADR-0011）。
 *
 * <p>频道文件库（ADR-0028）放在同一张表里，channel_id 是频道、没有主人：频道成员都能看、传、改、在库里移动，
 * 删别人传的要团队负责人；空间算团队的；不能分享出去（要给别人就发到聊天）。删掉的进删的人的回收站。
 */
@Service
class DriveService implements DriveLookup {

    private static final Logger log = LoggerFactory.getLogger(DriveService.class);

    static final Duration TRASH_KEEP = Duration.ofDays(30);
    /** 网盘里单个文件最大 2 GB（和聊天附件一样；大文件走分片上传） */
    static final long MAX_FILE_BYTES = AttachmentService.MAX_BYTES;
    /** 每人每小时最多往网盘传几个文件（上传整个文件夹时一个文件算一次） */
    static final int UPLOADS_PER_HOUR = 1000;
    static final int MAX_NAME = 200;
    /** 最后一个点后面（含点）超过这么长就不当扩展名 */
    private static final int MAX_EXTENSION = 20;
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

    /** 一项所在的空间：个人网盘（ownerId）或频道文件库（channelId） */
    record Space(UUID ownerId, UUID channelId) {
        UUID id() {
            return ownerId != null ? ownerId : channelId;
        }

        static Space of(ItemRow row) {
            return new Space(row.ownerId(), row.channelId());
        }
    }

    /** 频道文件库属于哪个频道、哪个团队 */
    record ChannelRef(UUID id, String name, UUID teamId, String teamName) {
    }

    record ItemView(UUID id, String name, boolean folder, UUID parentId, String mimeType, long size, Integer width,
                    Integer height, boolean image, boolean thumbnail, int childCount, UUID ownerId, UUID createdBy,
                    UUID updatedBy, Instant createdAt, Instant updatedAt, List<ShareView> shares, UUID channelId,
                    boolean preview, int version, int comments, boolean starred) {

        /** 带上我看到的评论数、我收藏没有（列表里一起查好） */
        ItemView with(int comments, boolean starred) {
            return new ItemView(id, name, folder, parentId, mimeType, size, width, height, image, thumbnail, childCount,
                ownerId, createdBy, updatedBy, createdAt, updatedAt, shares, channelId, preview, version, comments,
                starred);
        }
    }

    /**
     * 打开的文件夹：path 从我能看到的最上层到它自己（我的最上层是空的）；role 是我对它的权限。
     * 频道文件库里的带 channel（频道库的 role：成员 editor，团队负责人 owner）
     */
    /**
     * people：频道文件库里谁传的（id → 名字），个人网盘的为空。
     * notices：频道文件库的「文件更新提醒」开着没有（ADR-0029，个人网盘的为空），团队负责人（role owner）能改
     */
    record FolderView(UUID id, String name, UUID ownerId, String role, List<Named> path, List<ShareView> shares,
                      boolean sharedAbove, List<ItemView> items, ChannelRef channel, Map<UUID, String> people,
                      Boolean notices) {
    }

    /** 一项在哪：mine 我的网盘、shared 别人分享给我的（ownerName 是谁的）、channel 频道文件库。path 是上面的文件夹（我能看到的） */
    record Place(String kind, List<Named> path, ChannelRef channel, String ownerName) {
    }

    record Located(ItemView item, Place place, Instant openedAt) {
    }

    /** 「文件」页左栏的一个团队：我在的频道（各有几项）和团队空间 */
    record TeamLibrary(UUID id, String name, List<ChannelLibrary> channels, Usage usage) {
    }

    record ChannelLibrary(UUID id, String name, int count) {
    }

    record TrashView(ItemView item, String location, List<Named> path, long bytes, int descendants, Instant deletedAt,
                     Instant expiresAt, ChannelRef channel) {
    }

    record SharedView(ItemView item, String role, UUID sharedBy, String sharedByName, Instant sharedAt) {
    }

    /**
     * 管理后台「团队」页的文件部分：files 是频道文件库里有几个文件，used、quota 是团队空间，custom 是管理员单独调过，
     * kinds 是按类型（video、image、document、other）分的字节数。recent 是最近的文件，只有管理员自己在这个团队里时才有
     * （只列他在的频道里的），不在团队里是 null：不是成员看不到频道和文件（ADR-0019），只看数字
     */
    record TeamFiles(long files, long used, long quota, boolean custom, Map<String, Long> kinds, List<TeamFile> recent) {
    }

    record TeamFile(UUID id, String name, String mimeType, long size, UUID channelId, String channelName,
                    String parentName, UUID createdBy, String createdByName, Instant createdAt) {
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
    private final ConversationAccess conversations;
    private final RateLimiter limiter;
    private final ApplicationEventPublisher events;
    private final DriveNotices notices;
    private final DriveCommentRepository extras;
    private final DriveVersionRepository versionRows;
    private final VideoPlays plays;
    private final long defaultQuota;
    private final long defaultTeamQuota;

    DriveService(DriveRepository drive, AttachmentService attachments, UserDirectory directory, TeamMembership teams,
                 ConversationAccess conversations, RateLimiter limiter, ApplicationEventPublisher events,
                 DriveNotices notices, DriveCommentRepository extras, DriveVersionRepository versionRows,
                 VideoPlays plays,
                 @Value("${chat.drive.default-quota:5GB}") DataSize defaultQuota,
                 @Value("${chat.drive.default-team-quota:20GB}") DataSize defaultTeamQuota) {
        this.drive = drive;
        this.attachments = attachments;
        this.directory = directory;
        this.teams = teams;
        this.conversations = conversations;
        this.limiter = limiter;
        this.events = events;
        this.notices = notices;
        this.extras = extras;
        this.versionRows = versionRows;
        this.plays = plays;
        this.defaultQuota = defaultQuota.toBytes();
        this.defaultTeamQuota = defaultTeamQuota.toBytes();
    }

    // ---- 看 ----

    /** 打开一个文件夹；folderId 为空是我自己的最上层 */
    @Transactional(readOnly = true)
    FolderView folder(UUID userId, UUID folderId) {
        if (folderId == null) {
            var items = drive.children(userId, null);
            return new FolderView(null, null, userId, Role.OWNER.json(), List.of(), List.of(), false,
                views(userId, true, items), null, null, null);
        }
        var row = visibleRow(folderId, userId);
        if (!row.folder()) {
            throw notFound();
        }
        var role = roleOf(folderId, userId);
        if (row.channelId() != null) {
            var items = views(userId, false, drive.children(row.channelId(), folderId));
            return new FolderView(row.id(), row.name(), null, role.json(), drive.path(folderId), List.of(), false,
                items, channelRef(row.channelId()), uploaders(items), versionRows.noticesOn(row.channelId()));
        }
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
            views(userId, owner, drive.children(row.ownerId(), folderId)), null, null, null);
    }

    /** 频道文件库的最上层。不是频道成员：在团队里 403，不在 404 */
    @Transactional(readOnly = true)
    FolderView channelFolder(UUID userId, UUID channelId) {
        var role = channelAccess(channelId, userId);
        var items = views(userId, false, drive.children(channelId, null));
        return new FolderView(null, null, null, role.json(), List.of(), List.of(), false, items,
            channelRef(channelId), uploaders(items), versionRows.noticesOn(channelId));
    }

    /** 频道文件库里的东西是谁传的：id → 名字（离开公司的人不在里面，界面写「已不在」） */
    private Map<UUID, String> uploaders(List<ItemView> items) {
        var ids = items.stream().map(ItemView::createdBy).filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) {
            return Map.of();
        }
        var names = new java.util.HashMap<UUID, String>();
        directory.findAll(ids).forEach((id, u) -> names.put(id, u.displayName()));
        return names;
    }

    /** 我在的团队，每个团队列出我在的频道（各有几项）和团队空间 */
    @Transactional(readOnly = true)
    List<TeamLibrary> teamLibraries(UUID userId) {
        var all = conversations.briefs(conversations.conversationIdsOf(userId)).values().stream()
            .filter(b -> "channel".equals(b.type()) && b.teamId() != null).toList();
        // 话题没有自己的文件库
        var topics = drive.topicsAmong(all.stream().map(ConversationAccess.ConversationBrief::id).toList());
        var briefs = all.stream().filter(b -> !topics.contains(b.id())).toList();
        var counts = drive.channelCounts(briefs.stream().map(ConversationAccess.ConversationBrief::id).toList());
        var byTeam = new LinkedHashMap<UUID, List<ChannelLibrary>>();
        for (var b : briefs) {
            byTeam.computeIfAbsent(b.teamId(), k -> new ArrayList<>())
                .add(new ChannelLibrary(b.id(), b.name(), counts.getOrDefault(b.id(), 0)));
        }
        var names = byTeam.isEmpty() ? Map.<UUID, String>of() : teams.names(byTeam.keySet());
        var result = new ArrayList<TeamLibrary>();
        for (var e : byTeam.entrySet()) {
            var name = names.get(e.getKey());
            if (name == null) {
                continue;
            }
            var channels = new ArrayList<>(e.getValue());
            channels.sort(java.util.Comparator.comparing(c -> c.name() == null ? "" : c.name().toLowerCase(java.util.Locale.ROOT)));
            result.add(new TeamLibrary(e.getKey(), name, channels, teamUsage(e.getKey())));
        }
        result.sort(java.util.Comparator.comparing(t -> t.name().toLowerCase(java.util.Locale.ROOT)));
        return result;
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
        var items = decorate(userId, result.stream().map(SharedView::item).toList());
        var decorated = new ArrayList<SharedView>();
        for (int i = 0; i < result.size(); i++) {
            var v = result.get(i);
            decorated.add(new SharedView(items.get(i), v.role(), v.sharedBy(), v.sharedByName(), v.sharedAt()));
        }
        return decorated;
    }

    @Transactional(readOnly = true)
    List<TrashView> trash(UUID userId) {
        var result = new ArrayList<TrashView>();
        for (var t : drive.trash(userId)) {
            var path = t.originalParentId() == null ? List.<Named>of() : drive.path(t.originalParentId());
            var location = path.isEmpty() ? null : String.join(" › ", path.stream().map(Named::name).toList());
            var channel = t.item().channelId() == null ? null : channelRef(t.item().channelId());
            result.add(new TrashView(view(t.item(), 0, List.of()), location, path, t.bytes(), t.descendants(),
                t.item().deletedAt(), t.item().deletedAt().plus(TRASH_KEEP), channel));
        }
        return result;
    }

    @Transactional(readOnly = true)
    Usage usage(UUID userId) {
        var used = drive.usage(userId);
        return new Usage(used[0], used[1], quotaOf(userId));
    }

    /** 在页面里播放的视频：转好了是播放版（video/mp4，size 是它的大小），不然是原片 */
    record Play(ItemRow row, String key, String mimeType, long size) {
    }

    /** 网盘里预览视频：权限和看内容一样；现在这一版转好了给播放版，不然给原片（下载还是 content） */
    @Transactional(readOnly = true)
    Play play(UUID itemId, UUID userId) {
        var row = content(itemId, userId, false).row();
        var play = row.video() ? drive.play(itemId) : AttachmentRepository.Play.NONE;
        if (play.ready()) {
            return new Play(row, play.key(), "video/mp4", play.size());
        }
        return new Play(row, row.objectKey(), row.mimeType(), row.size());
    }

    /** 要给出去的内容：存储里的 key，或者（刚转好、没存下的预览）直接是 bytes */
    record Content(ItemRow row, String key, String mimeType, byte[] bytes) {
        Content(ItemRow row, String key, String mimeType) {
            this(row, key, mimeType, null);
        }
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

    InputStream open(Content content) throws IOException {
        return content.bytes() != null ? new java.io.ByteArrayInputStream(content.bytes()) : attachments.open(content.key());
    }

    // ---- 改 ----

    @Transactional
    ItemView createFolder(UUID userId, UUID parentId, UUID channelId, String name) {
        var space = writableSpace(parentId, channelId, userId);
        var clean = folderName(name);
        drive.lockSpace(space.id());
        if (drive.nameTaken(space.id(), parentId, clean, null)) {
            throw nameTaken();
        }
        checkDepth(parentId, 1);
        var row = newFolder(space, parentId, clean, userId);
        return view(row, 0, List.of());
    }

    /**
     * 上传一个文件到 parentId（为空是我的最上层）。path 是上传整个文件夹时文件的相对路径（「设计稿/图标/a.png」），
     * 里面的文件夹没有就建。重名的文件自动改成「名字 (1).扩展名」。空间不够 409 drive_full
     */
    @Transactional
    ItemView upload(UUID userId, UUID parentId, UUID channelId, String path, Incoming file) {
        var owner = writableSpace(parentId, channelId, userId);
        long wait = limiter.acquire("drive-upload:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        if (file.size() > MAX_FILE_BYTES) {
            throw tooLarge();
        }
        checkRoom(owner, file.size());
        var folders = folderSegments(path);
        checkDepth(parentId, folders.size());
        AttachmentService.Stored stored;
        try {
            stored = attachments.store(file, null);
        } catch (FileTooLargeException e) {
            throw tooLarge();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        try {
            // 文件存好了再拿锁：传得慢的不挡着别人。存下来以后才知道准确大小，再看一次空间
            claimRoom(owner, stored.size());
            drive.lockSpace(owner.id());
            // 传的时候文件夹可能被移到更深的地方了
            checkDepth(parentId, folders.size());
            var parent = parentId;
            for (var segment : folders) {
                parent = ensureFolder(owner, parent, segment, userId);
            }
            var row = ItemRow.created(UUID.randomUUID(), owner.ownerId(), parent, false,
                uniqueName(owner.id(), parent, stored.name()), stored.key(), stored.thumbKey(), stored.mimeType(),
                stored.size(), stored.width(), stored.height(), userId, owner.channelId());
            drive.insert(row);
            if (row.video()) {
                plays.queue(VideoPlays.Kind.DRIVE, row.id());
            }
            file.recorded();
            notices.added(row, userId);
            log.info("drive.uploaded id={} size={}", row.id(), row.size());
            return view(row, 0, List.of());
        } catch (RuntimeException e) {
            attachments.deleteQuietly(stored.key(), stored.thumbKey());
            throw e;
        }
    }

    /** 断网时改的另存的那一份；mine 是放在「我的文件」最上层 */
    record OfflineCopy(UUID id, String name, boolean mine) {
    }

    /**
     * 断网时改的不能存回原来的文件（ADR-0040）：另存一份。原来在网盘或频道里、那个文件夹还能放东西就放在旁边，
     * 不然（聊天里的附件、文件没了、没有权限了）放进「我的文件」
     */
    @Transactional
    OfflineCopy keepOffline(UUID userId, UUID besideId, String name, String mimeType, java.nio.file.Path file) throws IOException {
        long size = java.nio.file.Files.size(file);
        Space space = null;
        UUID parent = null;
        var beside = besideId == null ? null : drive.find(besideId).orElse(null);
        if (beside != null && beside.deletedAt() == null && roleOrNull(besideId, userId) != null) {
            try {
                // 别人网盘最上层的文件（parentId 空、不是频道的）旁边放不了
                if (beside.parentId() != null || beside.channelId() != null || userId.equals(beside.ownerId())) {
                    space = writableSpace(beside.parentId(), beside.channelId(), userId);
                    parent = beside.parentId();
                    checkRoom(space, size);
                }
            } catch (ApiException e) {
                space = null;
                parent = null;
            }
        }
        if (space == null) {
            space = new Space(userId, null);
        }
        claimRoom(space, size);
        drive.lockSpace(space.id());
        var key = attachments.storeFile(file, DocumentPreviews.MAX_PDF_BYTES);
        try {
            var row = ItemRow.created(UUID.randomUUID(), space.ownerId(), parent, false,
                uniqueName(space.id(), parent, fileName(name)), key, null, mimeType, size, null, null, userId, space.channelId());
            drive.insert(row);
            notices.added(row, userId);
            return new OfflineCopy(row.id(), row.name(), parent == null && userId.equals(space.ownerId()));
        } catch (RuntimeException e) {
            attachments.deleteQuietly(key, null);
            throw e;
        }
    }

    /** 聊天里的一个附件存一份到我的网盘，或者某个频道的文件库（parentId 为空放最上层） */
    @Transactional
    ItemView saveAttachment(UUID userId, UUID attachmentId, UUID parentId, UUID channelId) {
        var source = attachments.readable(attachmentId, userId);
        var owner = writableSpace(parentId, channelId, userId);
        checkRoom(owner, source.size());
        var created = new ArrayList<String>();
        try {
            var key = attachments.copyFile(source.objectKey(), created);
            var thumbKey = source.thumbKey() == null ? null : attachments.copyFile(source.thumbKey(), created);
            claimRoom(owner, source.size());
            drive.lockSpace(owner.id());
            var row = ItemRow.created(UUID.randomUUID(), owner.ownerId(), parentId, false,
                uniqueName(owner.id(), parentId, source.fileName()), key, thumbKey, source.mimeType(), source.size(),
                source.width(), source.height(), userId, owner.channelId());
            drive.insert(row);
            // 视频的播放版跟着附件的：转好的复制一份，还在排队的这边也排上（图片的屏幕版网盘里不用）
            var play = source.mimeType().startsWith("video/") ? attachments.playOf(attachmentId)
                : AttachmentRepository.Play.NONE;
            if (play.ready()) {
                drive.setPlay(row.id(), new AttachmentRepository.Play(attachments.copyFile(play.key(), created),
                    play.size(), play.state()));
            } else if ("pending".equals(play.state())) {
                plays.queue(VideoPlays.Kind.DRIVE, row.id());
            } else if (play.state() != null) {
                drive.setPlay(row.id(), new AttachmentRepository.Play(null, null, play.state()));
            }
            notices.added(row, userId);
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
        drive.lockSpace(row.space());
        // 等锁的时候可能刚被别人移走、删掉：重新看一次
        row = visibleRow(itemId, userId);
        if (drive.nameTaken(row.space(), row.parentId(), clean, row.id())) {
            throw nameTaken();
        }
        drive.rename(itemId, clean, userId);
        return shown(userId, itemId);
    }

    /**
     * 移动到同一个空间里的另一个文件夹（parentId 为空是这个空间的最上层）。个人网盘只有主人能移动；
     * 频道文件库里频道成员都能移动，但不能移出这个频道的库
     */
    @Transactional
    ItemView move(UUID userId, UUID itemId, UUID parentId) {
        var row = visibleRow(itemId, userId);
        requireRole(itemId, userId, row.channelId() != null ? Role.EDITOR : Role.OWNER);
        drive.lockSpace(row.space());
        // 等锁的时候可能刚被别人移走、删掉：重新看一次
        row = visibleRow(itemId, userId);
        if (parentId != null) {
            var target = visibleRow(parentId, userId);
            if (!target.folder() || !target.space().equals(row.space())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "drive_bad_target", "Move into one of your own folders");
            }
            if (drive.isWithin(parentId, itemId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "drive_bad_target", "A folder can't go inside itself");
            }
        }
        if (java.util.Objects.equals(row.parentId(), parentId)) {
            return shown(userId, itemId);
        }
        if (drive.nameTaken(row.space(), parentId, row.name(), row.id())) {
            throw nameTaken();
        }
        checkDepth(parentId, drive.height(itemId));
        drive.move(itemId, parentId, row.name(), userId);
        return shown(userId, itemId);
    }

    /** 删掉：个人网盘的进主人的回收站（编辑者删的也进主人的）；频道文件库的进删的人的，删别人传的要团队负责人 */
    @Transactional
    void delete(UUID userId, UUID itemId) {
        var row = visibleRow(itemId, userId);
        requireRole(itemId, userId, Role.EDITOR);
        if (row.channelId() != null && !userId.equals(row.createdBy())
            && roleOf(itemId, userId) != Role.OWNER) {
            throw new ApiException(HttpStatus.FORBIDDEN, "drive_forbidden", "Only team owners can delete files others added");
        }
        drive.moveToTrash(itemId, userId);
        log.info("drive.trashed id={}", itemId);
    }

    @Transactional
    ItemView restore(UUID userId, UUID itemId) {
        var row = trashedRow(itemId, userId);
        drive.lockSpace(row.space());
        // 等锁的时候可能已经恢复了、彻底删掉了：重新看一次
        row = trashedRow(itemId, userId);
        // 原来的文件夹不在了（或者也在回收站里、移到太深的地方了）就放回这个空间的最上层
        UUID parent = row.parentId();
        if (parent != null) {
            var access = drive.access(parent, userId).orElse(null);
            if (access == null || access.hidden() || tooDeep(parent, drive.height(itemId))) {
                parent = null;
            }
        }
        drive.restore(itemId, parent, uniqueName(row.space(), parent, row.name()));
        log.info("drive.restored id={}", itemId);
        return shown(userId, itemId);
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

    /** 删频道前（同一个事务里）记下它文件库里的文件；行跟着频道级联删掉 */
    @EventListener
    void on(ChannelDeleted event) {
        attachments.deleteAfterCommit(drive.keysForChannels(":id", event.conversationId()));
    }

    /** 删团队前记下所有频道文件库里的文件（删公司时各团队也会先发这个） */
    @EventListener
    void on(TeamDeleted event) {
        attachments.deleteAfterCommit(drive.keysForChannels("SELECT id FROM conversations WHERE team_id = :id",
            event.teamId()));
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
        var row = visibleRow(itemId, userId);
        requireRole(itemId, userId, Role.OWNER);
        if (row.channelId() != null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "drive_channel_no_share",
                "Files in a channel can't be shared; send them to a chat instead");
        }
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

    /** 团队空间：管理员看、调（只能是自己公司的团队）。bytes 为空是改回默认 */
    @Transactional
    Usage setTeamQuota(UUID adminId, UUID teamId, Long bytes) {
        requireAdminOfTeam(adminId, teamId);
        if (bytes != null && bytes < 0) {
            throw ApiException.invalidField("bytes", "negative", "Quota can't be negative");
        }
        drive.setTeamQuota(teamId, bytes);
        log.info("drive.team_quota_set team={} bytes={}", teamId, bytes);
        return teamUsage(teamId);
    }

    @Transactional(readOnly = true)
    Usage teamQuotaFor(UUID adminId, UUID teamId) {
        requireAdminOfTeam(adminId, teamId);
        return teamUsage(teamId);
    }

    long defaultTeamQuota() {
        return defaultTeamQuota;
    }

    Usage teamUsage(UUID teamId) {
        var used = drive.teamUsage(teamId);
        return new Usage(used[0], used[1], drive.teamQuota(teamId).orElse(defaultTeamQuota));
    }

    // ---- 最近打开、搜索 ----

    /** 打开（预览）了一个文件，记下来给「最近打开」用 */
    @Transactional
    void opened(UUID userId, UUID itemId) {
        var row = visibleRow(itemId, userId);
        if (!row.folder()) {
            drive.opened(userId, itemId);
        }
    }

    @Transactional(readOnly = true)
    List<Located> recent(UUID userId, int limit) {
        var result = new ArrayList<Located>();
        for (var o : drive.recentOpens(userId, limit * 4)) {
            var row = drive.find(o.itemId()).orElse(null);
            if (row == null || roleOrNull(o.itemId(), userId) == null) {
                continue;
            }
            result.add(new Located(view(row, 0, List.of()), placeOf(row, userId), o.openedAt()));
            if (result.size() == limit) {
                break;
            }
        }
        return decorateLocated(userId, result);
    }

    /** 按名字找我能打开的：我的网盘、我在的频道文件库、分享给我的 */
    @Transactional(readOnly = true)
    List<Located> search(UUID userId, String query, int limit) {
        var q = query == null ? "" : query.strip();
        if (q.isEmpty() || q.length() > 100) {
            throw ApiException.invalidField("q", "invalid", "Search for 1 to 100 characters");
        }
        var channels = conversations.briefs(conversations.conversationIdsOf(userId)).values().stream()
            .filter(b -> "channel".equals(b.type())).map(ConversationAccess.ConversationBrief::id).toList();
        var result = new ArrayList<Located>();
        for (var row : drive.search(userId, channels, q, limit)) {
            // 分享过来又被分享的人和我不在一家公司了之类的情况：再按权限看一次
            if (roleOrNull(row.id(), userId) != null) {
                result.add(new Located(view(row, 0, List.of()), placeOf(row, userId), null));
            }
        }
        return decorateLocated(userId, result);
    }

    /** 一项（聊天里的更新提醒、「动态」里点开用）：带它在哪；看不到 404 */
    @Transactional(readOnly = true)
    Located item(UUID userId, UUID itemId) {
        var row = visibleRow(itemId, userId);
        return decorateLocated(userId, List.of(new Located(view(row, 0, List.of()), placeOf(row, userId), null))).getFirst();
    }

    // ---- 收藏（ADR-0029） ----

    /** 收藏或取消收藏我能打开的一项 */
    @Transactional
    void star(UUID userId, UUID itemId, boolean on) {
        visibleRow(itemId, userId);
        extras.star(userId, itemId, on);
    }

    /** 我收藏的（还能打开的），新收藏的在前 */
    @Transactional(readOnly = true)
    List<Located> starred(UUID userId) {
        var result = new ArrayList<Located>();
        for (var id : extras.starred(userId, 500)) {
            var row = drive.find(id).orElse(null);
            if (row != null && roleOrNull(id, userId) != null) {
                result.add(new Located(view(row, 0, List.of()), placeOf(row, userId), null));
            }
        }
        return decorateLocated(userId, result);
    }

    // ---- 频道的「文件更新提醒」 ----

    /** 开关频道里的文件更新提醒：团队负责人才能改（成员 403，不在频道按 channelAccess） */
    @Transactional
    boolean setNotices(UUID userId, UUID channelId, boolean on) {
        if (channelAccess(channelId, userId) != Role.OWNER) {
            throw ApiException.forbidden();
        }
        versionRows.setNotices(channelId, on);
        log.info("drive.channel_notices channel={} on={}", channelId, on);
        return on;
    }

    // ---- DriveLookup ----

    @Override
    @Transactional(readOnly = true)
    public Map<UUID, Item> visible(UUID viewer, Collection<UUID> itemIds) {
        var result = new HashMap<UUID, Item>();
        for (var id : new LinkedHashSet<>(itemIds)) {
            if (roleOrNull(id, viewer) == null) {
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

    /** 我能看到的一项（没进回收站、是我的、分享给我了、或者在我在的频道的文件库里）；看不到 404 */
    ItemRow visibleRow(UUID itemId, UUID userId) {
        if (roleOrNull(itemId, userId) == null) {
            throw notFound();
        }
        return drive.find(itemId).orElseThrow(DriveService::notFound);
    }

    /**
     * 我回收站里的一项（删掉的那一项本身，不是它里面的）：我网盘里的，或者我在频道文件库里删的
     * （团队负责人也能恢复、永久删除频道里任何人删的）
     */
    private ItemRow trashedRow(UUID itemId, UUID userId) {
        var row = drive.find(itemId).orElseThrow(DriveService::notFound);
        if (row.deletedAt() == null) {
            throw notFound();
        }
        if (row.channelId() != null) {
            var role = channelRole(row.channelId(), userId);
            if (role == null || (role != Role.OWNER && !drive.deletedBy(itemId).map(userId::equals).orElse(false))) {
                throw notFound();
            }
            return row;
        }
        if (!userId.equals(row.ownerId())) {
            throw notFound();
        }
        return row;
    }

    Role roleOf(UUID itemId, UUID userId) {
        var role = roleOrNull(itemId, userId);
        if (role == null) {
            throw notFound();
        }
        return role;
    }

    Role roleOrNull(UUID itemId, UUID userId) {
        var access = drive.access(itemId, userId).orElse(null);
        if (access == null || access.hidden()) {
            return null;
        }
        if (access.channelId() != null) {
            return channelRole(access.channelId(), userId);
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

    /** 频道文件库：频道成员是 EDITOR（看、传、改、移动），团队负责人是 OWNER（还能删别人传的）；不是成员 null */
    Role channelRole(UUID channelId, UUID userId) {
        if (!conversations.isMember(channelId, userId)) {
            return null;
        }
        var team = conversations.teamOf(channelId).orElse(null);
        boolean admin = team != null && teams.roleOf(team, userId).map(r -> r == app.chat.team.Role.ADMIN).orElse(false);
        return admin ? Role.OWNER : Role.EDITOR;
    }

    /** 打开频道文件库：不是频道（或者不存在）404；在团队里但不在这个频道 403 */
    Role channelAccess(UUID channelId, UUID userId) {
        if (!"channel".equals(conversations.typeOf(channelId).orElse(null)) || drive.isTopic(channelId)) {
            throw notFound();
        }
        var role = channelRole(channelId, userId);
        if (role == null) {
            if (conversations.isTeamMember(channelId, userId)) {
                throw new ApiException(HttpStatus.FORBIDDEN, "not_channel_member", "You are not in this channel");
            }
            throw notFound();
        }
        return role;
    }

    private ChannelRef channelRef(UUID channelId) {
        var brief = conversations.briefs(List.of(channelId)).get(channelId);
        if (brief == null) {
            return new ChannelRef(channelId, null, null, null);
        }
        var teamName = brief.teamId() == null ? null : teams.names(List.of(brief.teamId())).get(brief.teamId());
        return new ChannelRef(channelId, brief.name(), brief.teamId(), teamName);
    }

    /** 一项在哪（「最近打开」和搜索结果下面那一行小字用） */
    Place placeOf(ItemRow row, UUID userId) {
        var path = new ArrayList<>(drive.path(row.id()));
        path.removeLast();
        if (row.channelId() != null) {
            return new Place("channel", path, channelRef(row.channelId()), null);
        }
        if (userId.equals(row.ownerId())) {
            return new Place("mine", path, null, null);
        }
        // 别人分享给我的：路径从分享给我的那一层开始
        int start = 0;
        while (start < path.size() && roleOrNull(path.get(start).id(), userId) == null) {
            start++;
        }
        var owner = directory.find(row.ownerId()).map(app.chat.identity.UserSummary::displayName).orElse(null);
        return new Place("shared", path.subList(start, path.size()), null, owner);
    }

    void requireRole(UUID itemId, UUID userId, Role needed) {
        if (roleOf(itemId, userId).compareTo(needed) < 0) {
            throw new ApiException(HttpStatus.FORBIDDEN, "drive_forbidden", "You can't change this");
        }
    }

    /**
     * 往这个文件夹里放东西：要能编辑；返回放进哪个空间（空间算它的）。
     * parentId 为空：channelId 也为空是我自己的最上层，有 channelId 是那个频道文件库的最上层
     */
    private Space writableSpace(UUID parentId, UUID channelId, UUID userId) {
        if (parentId == null) {
            if (channelId == null) {
                return new Space(userId, null);
            }
            channelAccess(channelId, userId);
            return new Space(null, channelId);
        }
        var row = visibleRow(parentId, userId);
        if (!row.folder()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "drive_bad_target", "That is not a folder");
        }
        requireRole(parentId, userId, Role.EDITOR);
        return Space.of(row);
    }

    /** 入库前最后算一次空间，并且占住：到事务结束前，同一个人（团队）的别的文件要等着，不会一起挤过上限 */
    void claimRoom(Space space, long bytes) {
        drive.lockQuota(space.channelId() == null ? space.ownerId()
            : conversations.teamOf(space.channelId()).orElse(space.channelId()));
        checkRoom(space, bytes);
    }

    void checkRoom(Space space, long bytes) {
        if (space.channelId() != null) {
            var team = conversations.teamOf(space.channelId()).orElse(null);
            var usage = team == null ? null : teamUsage(team);
            if (usage == null || usage.used() + bytes > usage.quota()) {
                throw new ApiException(HttpStatus.CONFLICT, "drive_team_full", "Not enough space left in this team");
            }
            return;
        }
        if (drive.usage(space.ownerId())[0] + bytes > quotaOf(space.ownerId())) {
            throw new ApiException(HttpStatus.CONFLICT, "drive_full", "Not enough space left");
        }
    }

    /** 放进 parentId 以后会不会超过 20 层；more 是要放进去的有几层文件夹 */
    private boolean tooDeep(UUID parentId, int more) {
        return (parentId == null ? 0 : drive.path(parentId).size()) + more > MAX_DEPTH;
    }

    private void checkDepth(UUID parentId, int more) {
        if (tooDeep(parentId, more)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "drive_too_deep", "Folders can be nested at most 20 deep");
        }
    }

    /** 调用前要先 lockSpace：两个文件同时传进同一个新文件夹时，后一个看得到前一个建好的 */
    private UUID ensureFolder(Space space, UUID parentId, String name, UUID by) {
        var existing = drive.childFolder(space.id(), parentId, name);
        if (existing.isPresent()) {
            return existing.get().id();
        }
        if (!drive.nameTaken(space.id(), parentId, name, null)) {
            return newFolder(space, parentId, name, by).id();
        }
        // 同名的是个文件：文件夹叫「名字 (1)」。一起传的下一个文件也走到这里，要进刚建的那个，不能每个文件各建一个
        for (int i = 1; i < 10_000; i++) {
            var candidate = numbered(name, i);
            var folder = drive.childFolder(space.id(), parentId, candidate);
            if (folder.isPresent()) {
                return folder.get().id();
            }
            if (!drive.nameTaken(space.id(), parentId, candidate, null)) {
                return newFolder(space, parentId, candidate, by).id();
            }
        }
        throw nameTaken();
    }

    private ItemRow newFolder(Space space, UUID parentId, String name, UUID by) {
        var row = ItemRow.created(UUID.randomUUID(), space.ownerId(), parentId, true, name, null, null, null, 0, null, null,
            by, space.channelId());
        drive.insert(row);
        return row;
    }

    /** 名字被占了就加「 (1)」「 (2)」……，加在扩展名前面 */
    private String uniqueName(UUID owner, UUID parentId, String name) {
        if (!drive.nameTaken(owner, parentId, name, null)) {
            return name;
        }
        for (int i = 1; i < 10_000; i++) {
            var candidate = numbered(name, i);
            if (!drive.nameTaken(owner, parentId, candidate, null)) {
                return candidate;
            }
        }
        throw nameTaken();
    }

    /** 「名字 (2).扩展名」。加上序号超过最长长度时截短前面的名字，扩展名留着（长得不像扩展名的当作名字的一部分） */
    static String numbered(String name, int i) {
        int dot = name.lastIndexOf('.');
        if (dot <= 0 || name.length() - dot > MAX_EXTENSION) {
            dot = name.length();
        }
        var tail = " (" + i + ")" + name.substring(dot);
        int keep = Math.min(dot, MAX_NAME - tail.length());
        if (keep < dot && Character.isHighSurrogate(name.charAt(keep - 1))) {
            keep--; // 不把一个表情切成两半
        }
        var stem = name.substring(0, keep);
        return (keep < dot ? stem.stripTrailing() : stem) + tail;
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
        return decorate(viewer, rows.stream()
            .map(r -> view(r.item(), r.childCount(), shares.getOrDefault(r.item().id(), List.of()))).toList());
    }

    /** 改完以后的这一项，和列表里看到的一样：里面有几项、分享给了谁（主人才看得到）、评论数、我收藏没有 */
    ItemView shown(UUID viewer, UUID itemId) {
        var listed = drive.listed(itemId).orElseThrow(DriveService::notFound);
        return views(viewer, viewer.equals(listed.item().ownerId()), List.of(listed)).getFirst();
    }

    /** 给一批要显示的项填上没解决的评论数、我收藏没有 */
    List<ItemView> decorate(UUID viewer, List<ItemView> items) {
        var ids = items.stream().map(ItemView::id).toList();
        var counts = extras.openCounts(items.stream().filter(i -> !i.folder()).map(ItemView::id).toList());
        var stars = extras.starredAmong(viewer, ids);
        return items.stream().map(i -> i.with(counts.getOrDefault(i.id(), 0), stars.contains(i.id()))).toList();
    }

    private List<Located> decorateLocated(UUID viewer, List<Located> list) {
        var items = decorate(viewer, list.stream().map(Located::item).toList());
        var result = new ArrayList<Located>();
        for (int i = 0; i < list.size(); i++) {
            result.add(new Located(items.get(i), list.get(i).place(), list.get(i).openedAt()));
        }
        return result;
    }

    static ItemView view(ItemRow row, int childCount, List<ShareView> shares) {
        return new ItemView(row.id(), row.name(), row.folder(), row.parentId(), row.mimeType(), row.size(), row.width(),
            row.height(), row.image(), row.thumbKey() != null || row.image(), childCount, row.ownerId(),
            row.createdBy(), row.updatedBy(), row.createdAt(), row.updatedAt(), shares, row.channelId(),
            !row.folder() && DocumentPreviews.previewable(row), row.version(), 0, false);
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

    private void requireAdminOfTeam(UUID adminId, UUID teamId) {
        if (!directory.isAdmin(adminId)) {
            throw ApiException.forbidden();
        }
        if (!drive.teamInCompanyOf(teamId, adminId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "team_not_found", "Team not found");
        }
    }

    @Transactional(readOnly = true)
    TeamFiles teamFiles(UUID adminId, UUID teamId) {
        requireAdminOfTeam(adminId, teamId);
        var kinds = drive.teamFileKinds(teamId);
        long files = 0;
        var bytes = new java.util.LinkedHashMap<String, Long>();
        for (var kind : List.of("video", "image", "document", "other")) {
            var row = kinds.get(kind);
            files += row == null ? 0 : row[0];
            bytes.put(kind, row == null ? 0 : row[1]);
        }
        var usage = teamUsage(teamId);
        List<TeamFile> recent = null;
        if (teams.roleOf(teamId, adminId).isPresent()) {
            var rows = drive.recentTeamFiles(teamId, adminId, 6);
            var people = directory.findAll(rows.stream().map(DriveRepository.TeamFileRow::createdBy)
                .filter(java.util.Objects::nonNull).distinct().toList());
            recent = rows.stream().map(r -> {
                var by = r.createdBy() == null ? null : people.get(r.createdBy());
                return new TeamFile(r.id(), r.name(), r.mimeType(), r.size(), r.channelId(), r.channelName(),
                    r.parentName(), r.createdBy(), by == null ? null : by.displayName(), r.createdAt());
            }).toList();
        }
        return new TeamFiles(files, usage.used(), usage.quota(), drive.teamQuota(teamId).isPresent(), bytes, recent);
    }

    static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "drive_item_not_found", "File or folder not found");
    }

    private static ApiException nameTaken() {
        return new ApiException(HttpStatus.CONFLICT, "drive_name_taken", "Something with this name is already here");
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "Files can be at most 2 GB");
    }

    private static ApiException invalidShare() {
        return new ApiException(HttpStatus.BAD_REQUEST, "drive_invalid_share",
            "You can share with colleagues, departments in your company and teams you are in");
    }
}
