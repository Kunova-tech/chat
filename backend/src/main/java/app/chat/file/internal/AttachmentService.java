package app.chat.file.internal;

import app.chat.conversation.ConversationAccess;
import app.chat.conversation.MessageAttachments;
import app.chat.file.FileStorage;
import app.chat.file.FileTooLargeException;
import app.chat.file.internal.AttachmentRepository.AttachmentRow;
import app.chat.shared.image.Images;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.tally.SharedTally;
import app.chat.shared.web.ApiException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/**
 * 上传、下载附件，并实现会话模块的 {@link MessageAttachments}。
 * 能不能下载只看「是不是这个会话的成员」（ADR-0010），每次下载都查，没有公开链接（ADR-0008）。
 * 日志只记 id 和大小，不记文件名（ADR-0011）。
 */
@Service
class AttachmentService implements MessageAttachments {

    private static final Logger log = LoggerFactory.getLogger(AttachmentService.class);

    /** 单个文件上限 2 GB，什么类型都一样。大文件网页走分片上传（UploadSessions），一个请求的 multipart 上限见 application.yml */
    static final long MAX_BYTES = 2L * 1024 * 1024 * 1024;
    /** 不超过这么大的图片才量尺寸、做缩略图（再大的当普通文件） */
    static final long MAX_IMAGE_BYTES = 25L * 1024 * 1024;
    /** 每人每小时最多上传几个文件，防止有人把硬盘塞满 */
    static final int UPLOADS_PER_HOUR = 200;
    private static final int HEAD = 128 * 1024;
    private static final tools.jackson.databind.json.JsonMapper JSON = tools.jackson.databind.json.JsonMapper.builder().build();
    private static final Set<String> THUMBNAIL_TYPES = Set.of("image/png", "image/jpeg");
    private static final Set<String> SIZED_TYPES = Set.of("image/png", "image/jpeg", "image/gif");

    record Upload(UUID id, String fileName, String mimeType, long size, Integer width, Integer height, boolean image,
                  boolean thumbnail, Integer durationMs, String waveform, Integer videoMs, boolean round) {
    }

    record Download(AttachmentRow row, String key, String mimeType, boolean thumbnail) {
    }

    private final AttachmentRepository attachments;
    private final FileStorage storage;
    private final ConversationAccess access;
    private final RateLimiter limiter;
    private final VideoPosters posters;
    private final VideoPlays plays;
    private final ImageViews views;
    private final VideoEdits edits;
    private final TransactionTemplate tx;

    AttachmentService(AttachmentRepository attachments, FileStorage storage, ConversationAccess access,
                      RateLimiter limiter, VideoPosters posters, VideoPlays plays, VideoEdits edits,
                      ImageViews views, PlatformTransactionManager transactions) {
        this.tx = new TransactionTemplate(transactions);
        this.views = views;
        this.edits = edits;
        this.attachments = attachments;
        this.storage = storage;
        this.access = access;
        this.limiter = limiter;
        this.posters = posters;
        this.plays = plays;
    }

    /** 在页面里播放的那份：转好的播放版，或者原片。settled：以后不会再变（浏览器可以一直缓存） */
    record Play(AttachmentRow row, String key, String mimeType, long size, boolean settled) {
    }

    /** 语音消息最长 2 分钟；录音那端到点自动停，这里多留几秒余量 */
    static final int MAX_VOICE_MS = 125_000;
    private static final java.util.regex.Pattern WAVEFORM = java.util.regex.Pattern.compile("[0-9]{1,64}");

    /** 上传语音消息时多带的两样：时长（毫秒）和波形（每格一个 0–9 的数字） */
    record Voice(int durationMs, String waveform) {
    }

    Upload upload(UUID conversationId, UUID userId, MultipartFile file) {
        return upload(conversationId, userId, Incoming.of(file), null, null);
    }

    private static ApiException invalidRound() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_round",
            "A video message has to be a short video (at most 60 seconds)");
    }

    /** 圆形视频消息最长 60 秒（录的那端到点自动停，这里多留几秒余量），最大 25 MB（480×480、约 1 Mbps，60 秒约 8 MB） */
    static final int MAX_ROUND_MS = 65_000;
    static final long MAX_ROUND_BYTES = 25L * 1024 * 1024;

    /**
     * 上传附件。voice 不为空时是一段语音：文件开头必须像 webm / ogg / mp4 音频（浏览器录音的格式），
     * 时长 1 毫秒到 {@link #MAX_VOICE_MS}，否则 400 invalid_voice；波形格式不对就不要波形。
     * roundMs 不为空是圆形视频消息，值是录的那端量好的时长：1 毫秒到 {@link #MAX_ROUND_MS}，文件必须是视频、
     * 不超过 {@link #MAX_ROUND_BYTES}，服务器量得出时长的也不超过 {@link #MAX_ROUND_MS}，否则 400 invalid_round。
     * 服务器量不出时长（没装 ffmpeg）时 videoMs 用 roundMs。
     */
    Upload upload(UUID conversationId, UUID userId, Incoming file, Voice voice, Integer roundMs) {
        boolean round = roundMs != null;
        if (round && (voice != null || roundMs <= 0 || roundMs > MAX_ROUND_MS)) {
            throw invalidRound();
        }
        if (voice != null && (voice.durationMs() <= 0 || voice.durationMs() > MAX_VOICE_MS)) {
            throw invalidVoice();
        }
        var type = access.typeOf(conversationId).orElseThrow(() ->
            new ApiException(HttpStatus.NOT_FOUND, "conversation_not_found", "Conversation not found"));
        if (!access.isMember(conversationId, userId)) {
            throw notMember(conversationId, userId, type);
        }
        // 频道的附件记在团队名下；聊天（私聊、小群）不属于团队，为 null
        var teamId = access.teamOf(conversationId).orElse(null);
        long wait = limiter.acquire("upload:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        Stored stored;
        try {
            stored = store(file, voice);
        } catch (FileTooLargeException e) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large",
                "Files can be at most 2 GB");
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        if (round && (!stored.mimeType().startsWith("video/") || stored.size() > MAX_ROUND_BYTES
            || stored.videoMs() != null && stored.videoMs() > MAX_ROUND_MS)) {
            deleteQuietly(stored.key(), stored.thumbKey());
            throw invalidRound();
        }
        var videoMs = round && stored.videoMs() == null ? roundMs : stored.videoMs();
        try {
            var row = new AttachmentRow(UUID.randomUUID(), teamId, conversationId, null, userId, stored.key(),
                stored.thumbKey(), stored.name(), stored.mimeType(), stored.size(), stored.width(), stored.height(),
                stored.durationMs(), stored.waveform(), videoMs, round, Instant.now());
            // 一起成或一起不成：没记成的话，分片传上来的内容还留着，能再来一次
            tx.executeWithoutResult(status -> {
                attachments.insert(row);
                queueVersion(row);
                file.recorded();
            });
            log.info("attachment.uploaded id={} size={} image={} thumbnail={} voice={}", row.id(), stored.size(),
                row.image(), stored.thumbKey() != null, row.voice());
            return new Upload(row.id(), stored.name(), stored.mimeType(), stored.size(), stored.width(),
                stored.height(), row.image(), stored.thumbKey() != null, stored.durationMs(), stored.waveform(),
                videoMs, round);
        } catch (RuntimeException e) {
            deleteQuietly(stored.key(), stored.thumbKey());
            throw e;
        }
    }

    /**
     * 把网盘里的一个文件复制成这个会话里还没发出去的附件（「发到聊天」），之后照常带着 id 发消息。
     * 权限和上传一样：不是成员聊天 404、频道 403；也算进每小时上传的次数
     */
    Upload copyIn(UUID conversationId, UUID userId, DriveRepository.ItemRow file) {
        var type = access.typeOf(conversationId).orElseThrow(() ->
            new ApiException(HttpStatus.NOT_FOUND, "conversation_not_found", "Conversation not found"));
        if (!access.isMember(conversationId, userId)) {
            throw notMember(conversationId, userId, type);
        }
        if (file.size() > MAX_BYTES) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large",
                "Files can be at most 2 GB");
        }
        long wait = limiter.acquire("upload:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        var created = new ArrayList<String>();
        try {
            var key = copyFile(file.objectKey(), created);
            var thumbKey = file.thumbKey() == null ? null : copyFile(file.thumbKey(), created);
            var row = new AttachmentRow(UUID.randomUUID(), access.teamOf(conversationId).orElse(null), conversationId,
                null, userId, key, thumbKey, file.name(), file.mimeType(), file.size(), file.width(), file.height(),
                null, null, null, false, Instant.now());
            attachments.insert(row);
            queueVersion(row);
            log.info("attachment.from_drive id={} size={}", row.id(), row.size());
            return new Upload(row.id(), row.fileName(), row.mimeType(), row.size(), row.width(), row.height(),
                row.image(), thumbKey != null || row.image(), null, null, null, false);
        } catch (IOException e) {
            created.forEach(k -> deleteQuietly(k, null));
            throw new UncheckedIOException(e);
        } catch (RuntimeException e) {
            created.forEach(k -> deleteQuietly(k, null));
            throw e;
        }
    }

    /**
     * 剪一个还没发出去的视频（发之前的「编辑」）：剪头尾、裁画面、转、翻，做成一个新的、还没发出去的附件返回（文件名换成 .mp4）。
     * 原来那个不动（还没发出去，24 小时后照常被清掉；网页改主意重新剪时还从它剪）。
     * 只有上传的人能剪、而且还没发出去，不然 404；不是视频、参数不对 400 invalid_video_edit；
     * 服务器没有 ffmpeg 503 video_edit_unavailable，排队太久 503 video_edit_busy，剪不出来（坏视频）422 video_edit_failed。
     * 要等剪完才返回（几秒到几分钟）
     */
    Upload editVideo(UUID attachmentId, UUID userId, VideoEdits.Edit edit) {
        var row = attachments.find(attachmentId).orElseThrow(AttachmentService::notFound);
        if (row.messageId() != null || !row.uploaderId().equals(userId)) {
            throw notFound();
        }
        // 结束时间不能超过视频的长度（量得出的话，多留一秒余量）
        if (!row.video() || row.round() || edit == null || !edit.valid()
            || row.videoMs() != null && edit.endMs() > row.videoMs() + 1000) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_video_edit", "This video edit is not valid");
        }
        var source = storage.localPath(row.objectKey());
        if (!edits.available() || source == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "video_edit_unavailable", "Videos cannot be edited here");
        }
        long wait = limiter.acquire("upload:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        java.nio.file.Path made;
        try {
            made = edits.make(source, edit);
        } catch (VideoEdits.BusyException e) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "video_edit_busy", "Too many videos are being edited, try again");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "video_edit_busy", "The server is shutting down");
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        if (made == null) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "video_edit_failed", "This video could not be edited");
        }
        var key = storage.newKey();
        String thumbKey = null;
        try {
            long size = java.nio.file.Files.size(made);
            storage.storeFile(key, made, MAX_BYTES);
            var poster = posters.poster(storage.localPath(key));
            if (poster != null) {
                thumbKey = storage.newKey();
                storage.store(thumbKey, new ByteArrayInputStream(poster.jpeg()), MAX_IMAGE_BYTES);
            }
            var name = mp4Name(row.fileName());
            var videoMs = poster != null && poster.durationMs() != null ? poster.durationMs() : edit.endMs() - edit.startMs();
            var copy = new AttachmentRow(UUID.randomUUID(), row.teamId(), row.conversationId(), null, userId, key, thumbKey,
                name, "video/mp4", size, poster == null ? null : poster.width(), poster == null ? null : poster.height(),
                null, null, videoMs, false, Instant.now());
            attachments.insert(copy);
            plays.queue(copy.id());
            log.info("attachment.video_edited id={} from={} size={}", copy.id(), row.id(), size);
            return new Upload(copy.id(), name, copy.mimeType(), size, copy.width(), copy.height(), false, thumbKey != null,
                null, null, videoMs, false);
        } catch (IOException e) {
            deleteQuietly(key, thumbKey);
            throw new UncheckedIOException(e);
        } catch (RuntimeException e) {
            deleteQuietly(key, thumbKey);
            throw e;
        } finally {
            try {
                java.nio.file.Files.deleteIfExists(made);
            } catch (IOException ignored) {
                // 工作目录里的临时文件，重启时会清
            }
        }
    }

    /** 剪过的视频都是 MP4：原来的名字换个扩展名 */
    static String mp4Name(String name) {
        int dot = name.lastIndexOf('.');
        return (dot > 0 ? name.substring(0, dot) : name.isEmpty() ? "video" : name) + ".mp4";
    }

    /** 能看的一个附件（「存到我的文件」用）：权限和下载一样，看不到的 404 / 403 */
    AttachmentRow readable(UUID attachmentId, UUID userId) {
        return download(attachmentId, userId, false).row();
    }

    /** 某一版（null 是最新的）；那一版已经清掉了 404 version_not_found */
    AttachmentRow readable(UUID attachmentId, UUID userId, Integer version) {
        var row = readable(attachmentId, userId);
        return version == null ? row : atVersion(row, version);
    }

    AttachmentRow atVersion(AttachmentRow row, int version) {
        return version == row.version() ? row : attachments.oldVersions(row.id()).stream()
            .filter(v -> v.number() == version).findFirst().map(row::at)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "version_not_found", "That version is gone"));
    }

    /** 存好的一个文件：硬盘上的 key、缩略图的 key（没有是 null）、文件名、认出来的类型和尺寸。附件和网盘（DriveService）共用 */
    record Stored(String key, String thumbKey, String name, String mimeType, long size, Integer width, Integer height,
                  Integer durationMs, String waveform, Integer videoMs) {
    }

    /** 存着的 key 和本机的 file 是不是一个字节都不差 */
    boolean sameContent(String key, java.nio.file.Path file) throws IOException {
        try (var now = storage.open(key); var next = java.nio.file.Files.newInputStream(file)) {
            var a = new byte[64 * 1024];
            var b = new byte[64 * 1024];
            while (true) {
                int n = now.readNBytes(a, 0, a.length);
                int m = next.readNBytes(b, 0, b.length);
                if (n != m || !java.util.Arrays.equals(a, 0, n, b, 0, m)) {
                    return false;
                }
                if (n == 0) {
                    return true;
                }
            }
        }
    }

    /** 把本机的 file 存进存储，返回 key */
    String storeFile(java.nio.file.Path file, long maxBytes) throws IOException {
        var key = storage.newKey();
        try (var in = java.nio.file.Files.newInputStream(file)) {
            storage.store(key, in, maxBytes);
        }
        return key;
    }

    /**
     * 把上传的文件存进存储：按文件头认类型（不信扩展名），图片量尺寸、做缩略图。
     * 超过 {@link #MAX_BYTES} 抛 {@link FileTooLargeException}。出错时已经存下的都删掉再抛
     */
    Stored store(Incoming file, Voice voice) throws IOException {
        var key = storage.newKey();
        String thumbKey = null;
        try {
            long size = file.storeInto(storage, key, MAX_BYTES);
            if (size == 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "file_empty", "The file is empty");
            }
            var name = cleanName(file.originalName());
            var head = readHead(key);
            Integer width = null;
            Integer height = null;
            Integer durationMs = null;
            String waveform = null;
            Integer videoMs = null;
            String mime;
            if (voice != null) {
                mime = sniffAudio(head);
                if (mime == null) {
                    throw invalidVoice();
                }
                durationMs = voice.durationMs();
                waveform = voice.waveform() != null && WAVEFORM.matcher(voice.waveform()).matches()
                    ? voice.waveform() : null;
            } else {
                mime = Images.sniff(head, head.length);
            }
            if (voice != null) {
                // 语音不是图片，不用量尺寸、做缩略图
            } else if (mime == null) {
                // 视频也按文件头认（不信扩展名），认不出再按扩展名猜个图标
                var video = sniffVideo(head);
                mime = video != null ? video : byExtension(name);
                if (video != null) {
                    // 视频截一帧当封面（没装 ffmpeg、截不出来就没有，前端自己画第一帧）
                    var poster = posters.poster(storage.localPath(key));
                    if (poster != null) {
                        var posterKey = storage.newKey();
                        storage.store(posterKey, new ByteArrayInputStream(poster.jpeg()), MAX_IMAGE_BYTES);
                        thumbKey = posterKey;
                        width = poster.width();
                        height = poster.height();
                        videoMs = poster.durationMs();
                    }
                }
            } else if (SIZED_TYPES.contains(mime) && size <= MAX_IMAGE_BYTES) {
                try {
                    var dims = sizeOf(key);
                    if (dims != null) {
                        int orientation = mime.equals("image/jpeg") ? Images.exifOrientation(head, head.length) : 1;
                        boolean swap = Images.swapsSides(orientation);
                        width = swap ? dims.height() : dims.width();
                        height = swap ? dims.width() : dims.height();
                        thumbKey = thumbnail(key, mime, dims, orientation);
                    }
                } catch (IOException | RuntimeException e) {
                    // 开头像图片、却解不开：当普通文件存，不在页面里当图片显示
                    log.info("attachment.not_an_image size={}", size);
                    mime = "application/octet-stream";
                    width = null;
                    height = null;
                }
            }
            return new Stored(key, thumbKey, name, mime, size, width, height, durationMs, waveform, videoMs);
        } catch (IOException | RuntimeException e) {
            deleteQuietly(key, thumbKey);
            throw e;
        }
    }

    /** 会话「文件」分页、详情面板里的一个文件：文件本身，加上在哪条消息里、谁发的、什么时候 */
    record SharedFile(UUID id, String fileName, String mimeType, long size, Integer width, Integer height, boolean image,
                      boolean thumbnail, UUID messageId, long seq, UUID senderId, Instant createdAt, Integer videoMs,
                      int version) {
    }

    /**
     * total 是一共几个文件，只在第一页算，往后翻是 null。days（每天几个，新的在前）、senders（这一类里谁发过，发得多的在前，
     * 不受 sender 筛选影响）也只在第一页有，而且要给了时区
     */
    record SharedPage(List<SharedFile> files, boolean hasMore, Long total, List<SharedTally.Day> days, List<UUID> senders) {
    }

    static final int SHARED_MAX = 100;
    /** 一条消息最多几个附件（ConversationDtos 里的 attachmentIds） */
    private static final int MAX_PER_MESSAGE = 10;

    /**
     * 这个会话里发过的文件和图片（不含语音消息）。不是成员和下载一样：聊天 404，频道 403。
     * 翻页按消息的 seq，所以一条消息里的几个总在同一页（这一页会比 limit 多几个），不然下一页会跳过剩下的
     */
    SharedPage shared(UUID conversationId, UUID userId, AttachmentRepository.SharedQuery query, int limit, ZoneId zone) {
        var type = access.typeOf(conversationId).orElseThrow(() ->
            new ApiException(HttpStatus.NOT_FOUND, "conversation_not_found", "Conversation not found"));
        if (!access.isMember(conversationId, userId)) {
            throw notMember(conversationId, userId, type);
        }
        int size = Math.clamp(limit, 1, SHARED_MAX);
        var rows = attachments.shared(conversationId, userId, query, size + MAX_PER_MESSAGE);
        int end = Math.min(size, rows.size());
        while (end > 0 && end < rows.size() && rows.get(end).seq() == rows.get(end - 1).seq()) {
            end++;
        }
        var files = rows.subList(0, end).stream().map(r -> {
            var a = r.attachment();
            return new SharedFile(a.id(), a.fileName(), a.mimeType(), a.size(), a.width(), a.height(), a.image(),
                a.thumbKey() != null || a.image(), r.messageId(), r.seq(), r.senderId(), r.sentAt(), a.videoMs(), a.version());
        }).toList();
        boolean hasMore = rows.size() > end;
        if (query.cursor() != null) {
            return new SharedPage(files, hasMore, null, null, null);
        }
        if (zone == null) {
            return new SharedPage(files, hasMore,
                attachments.countShared(conversationId, userId, query), null, null);
        }
        var tally = new SharedTally(zone, query.sender());
        for (var c : attachments.countSharedByQuarter(conversationId, userId, query)) {
            tally.add(c.senderId(), c.quarter(), c.count());
        }
        return new SharedPage(files, hasMore, tally.total(), tally.days(), tally.senders());
    }

    /**
     * 几个附件打成一个 zip 下载（右键「全部下载」、多选下载）。每个都按单个下载的权限查，有一个看不到就整个 404 / 403。
     * 视频给原片；同名的加「 (1)」；最多 500 个、2 GB，和网盘打包一样
     */
    DriveDownloads.ZipPlan zipPlan(List<UUID> ids, UUID userId) {
        var unique = new ArrayList<>(new java.util.LinkedHashSet<>(ids));
        if (unique.isEmpty() || unique.size() > DriveDownloads.MAX_SELECTED) {
            throw ApiException.invalidField("ids", "invalid", "Pick 1 to " + DriveDownloads.MAX_SELECTED + " files");
        }
        var entries = new ArrayList<DriveDownloads.ZipEntrySpec>();
        var names = new java.util.HashSet<String>();
        long bytes = 0;
        for (var id : unique) {
            var row = download(id, userId, false).row();
            bytes += row.size();
            if (bytes > DriveDownloads.MAX_ZIP_BYTES) {
                throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "zip_too_large",
                    "Downloads can be at most 2 GB at once");
            }
            var name = row.fileName().isBlank() ? "file" : row.fileName();
            entries.add(new DriveDownloads.ZipEntrySpec(DriveDownloads.unique(names, name), row.objectKey()));
        }
        return new DriveDownloads.ZipPlan("files.zip", entries, bytes);
    }

    /** 下载原文件或缩略图。还没发出去的附件只有上传的人能看（输入框里的预览） */
    Download download(UUID attachmentId, UUID userId, boolean thumbnail) {
        var row = attachments.find(attachmentId).orElseThrow(AttachmentService::notFound);
        if (row.messageId() == null) {
            if (!row.uploaderId().equals(userId)) {
                throw notFound();
            }
        } else if (!access.isMember(row.conversationId(), userId)) {
            throw notMember(row.conversationId(), userId, access.typeOf(row.conversationId()).orElse("channel"));
        }
        if (!thumbnail) {
            return new Download(row, row.objectKey(), row.mimeType(), false);
        }
        if (row.thumbKey() != null) {
            return new Download(row, row.thumbKey(), row.mimeType().equals("image/png") ? "image/png" : "image/jpeg", true);
        }
        if (row.image()) {
            // 小图、gif、webp 没有单独的缩略图，直接给原图
            return new Download(row, row.objectKey(), row.mimeType(), true);
        }
        throw notFound();
    }

    /** 视频排进转播放版的队，大图排进做屏幕版的队 */
    private void queueVersion(AttachmentRow row) {
        if (row.video()) {
            plays.queue(row.id());
        } else if (ImageViews.wanted(row.mimeType(), row.size())) {
            views.queue(row.id());
        }
    }

    /**
     * 在页面里看的那份（权限和下载一样）：视频转好了是播放版（video/mp4），图片做好了是屏幕版（image/jpeg），不然是原文件。
     * 别的文件也给原文件
     */
    Play play(UUID attachmentId, UUID userId) {
        var row = download(attachmentId, userId, false).row();
        var play = row.video() || row.image() ? attachments.play(attachmentId) : AttachmentRepository.Play.NONE;
        if (play.ready()) {
            return new Play(row, play.key(), row.image() ? "image/jpeg" : "video/mp4", play.size(), true);
        }
        return new Play(row, row.objectKey(), row.mimeType(), row.size(), !"pending".equals(play.state()));
    }

    /** 附件的播放版（存到网盘时跟着复制）；调用方已经查过能不能看 */
    AttachmentRepository.Play playOf(UUID attachmentId) {
        return attachments.play(attachmentId);
    }

    InputStream open(String key) throws IOException {
        return storage.open(key);
    }

    // ---- MessageAttachments ----

    @Override
    public void attach(UUID messageId, UUID conversationId, UUID senderId, List<UUID> attachmentIds, boolean keepOriginals) {
        if (attachmentIds.size() > MAX_PER_MESSAGE) {
            throw invalidAttachment();
        }
        for (int i = 0; i < attachmentIds.size(); i++) {
            if (!attachments.claim(attachmentIds.get(i), messageId, conversationId, senderId, i, keepOriginals)) {
                throw invalidAttachment();
            }
        }
    }

    @Override
    public void copyToMessage(UUID fromMessageId, UUID toMessageId, UUID toConversationId, UUID uploaderId, UUID only) {
        var sources = attachments.forMessages(List.of(fromMessageId)).getOrDefault(fromMessageId, List.of()).stream()
            .filter(a -> only == null || a.id().equals(only)).toList();
        if (sources.isEmpty()) {
            return;
        }
        var teamId = access.teamOf(toConversationId).orElse(null);
        var created = new ArrayList<String>();
        // 事务没提交（后面哪个目标失败了、整个转发回滚）就把新存的文件删掉，不留孤儿文件
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCompletion(int status) {
                    if (status != STATUS_COMMITTED) {
                        created.forEach(k -> deleteQuietly(k, null));
                    }
                }
            });
        }
        try {
            for (int i = 0; i < sources.size(); i++) {
                var source = sources.get(i);
                var key = copyFile(source.objectKey(), created);
                var thumbKey = source.thumbKey() == null ? null : copyFile(source.thumbKey(), created);
                var id = UUID.randomUUID();
                attachments.insertAttached(new AttachmentRow(id, teamId, toConversationId, toMessageId,
                    uploaderId, key, thumbKey, source.fileName(), source.mimeType(), source.size(), source.width(),
                    source.height(), source.durationMs(), source.waveform(), source.videoMs(), source.round(), Instant.now()), i);
                attachments.inheritOriginal(source.id(), id);
                // 视频的播放版、图片的屏幕版跟着原来的：转好的也复制一份；还在排队的新的这条也排上（不等原来那条）
                var play = attachments.play(source.id());
                if (play.ready()) {
                    attachments.setPlay(id, new AttachmentRepository.Play(copyFile(play.key(), created), play.size(),
                        play.state()));
                } else if ("pending".equals(play.state())) {
                    if (source.image()) {
                        views.queue(id);
                    } else {
                        plays.queue(id);
                    }
                } else if (play.state() != null) {
                    attachments.setPlay(id, new AttachmentRepository.Play(null, null, play.state()));
                }
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    String copyFile(String sourceKey, List<String> created) throws IOException {
        var key = storage.newKey();
        created.add(key);
        storage.copy(sourceKey, key);
        return key;
    }

    @Override
    public Map<UUID, List<Attachment>> forMessages(Collection<UUID> messageIds) {
        return attachments.forMessages(messageIds).entrySet().stream().collect(Collectors.toMap(
            Map.Entry::getKey,
            e -> e.getValue().stream().map(AttachmentService::view).toList()));
    }

    @Override
    public void removeForMessage(UUID messageId) {
        deleteAfterCommit(attachments.deleteForMessage(messageId));
    }

    private static final java.util.regex.Pattern CELL = java.util.regex.Pattern.compile("[A-Z]{1,3}[1-9][0-9]{0,6}");
    private static final int MAX_QUOTED_TEXT = 100;

    @Override
    public FileQuote quote(UUID conversationId, UUID attachmentId, Integer version, Integer page, String sheet, String cell) {
        var latest = attachments.find(attachmentId)
            .filter(a -> a.messageId() != null && a.conversationId().equals(conversationId))
            .orElseThrow(AttachmentService::invalidQuote);
        var row = version == null ? latest : atVersion(latest, version);
        if (page != null) {
            if (sheet != null || cell != null || page < 1 || page > 100_000 || !AttachmentPreviews.paged(row)) {
                throw invalidQuote();
            }
            return new FileQuote(attachmentId, row.version(), page, null, null, null);
        }
        if (sheet == null || cell == null || !CELL.matcher(cell).matches() || !AttachmentPreviews.sheet(row)) {
            throw invalidQuote();
        }
        return new FileQuote(attachmentId, row.version(), null, sheet, cell, cellText(row, sheet, cell));
    }

    /** 那一格里的字，从读好的表格里拿，不信网页报上来的。空的格子、表格还没读过是 null */
    private String cellText(AttachmentRow row, String sheet, String cell) {
        var key = attachments.previewKey(row.id(), row.version()).orElse(null);
        if (key == null) {
            return null;
        }
        int letters = (int) cell.chars().filter(Character::isLetter).count();
        int col = org.apache.poi.ss.util.CellReference.convertColStringToIndex(cell.substring(0, letters));
        int number = Integer.parseInt(cell.substring(letters));
        try (InputStream in = storage.open(key)) {
            for (var s : JSON.readTree(in).path("sheets")) {
                if (!s.path("name").asString().equals(sheet)) {
                    continue;
                }
                for (var r : s.path("rows")) {
                    if (r.path("r").asInt() != number) {
                        continue;
                    }
                    for (var c : r.path("c")) {
                        if (c.path(0).asInt() == col) {
                            var text = c.path(1).asString().strip().replaceAll("\\s+", " ");
                            return text.isEmpty() ? null
                                : text.codePointCount(0, text.length()) <= MAX_QUOTED_TEXT ? text
                                : text.substring(0, text.offsetByCodePoints(0, MAX_QUOTED_TEXT)) + "…";
                        }
                    }
                }
                return null;
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        throw invalidQuote();
    }

    @Override
    public Map<UUID, QuotedFile> quoted(Collection<UUID> attachmentIds) {
        return attachments.sentByIds(attachmentIds).stream().collect(Collectors.toMap(AttachmentRow::id,
            a -> new QuotedFile(view(a), a.messageId(), a.uploaderId(), a.createdAt())));
    }

    private static ApiException invalidQuote() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_quote",
            "You can only quote a page or cell of a file sent in this conversation");
    }

    // ---- 清理（FileMaintenance 调用）----

    /** 记录已经删了（或者马上会被级联删掉），等事务提交后再删硬盘上的文件；没有事务就马上删 */
    void deleteAfterCommit(List<String> keys) {
        if (keys.isEmpty()) {
            return;
        }
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    keys.forEach(k -> deleteQuietly(k, null));
                }
            });
        } else {
            keys.forEach(k -> deleteQuietly(k, null));
        }
    }

    List<String> keysForTeam(UUID teamId) {
        return attachments.keysForTeam(teamId);
    }

    List<String> keysForUploaders(java.util.Collection<UUID> uploaderIds) {
        return attachments.keysForUploaders(uploaderIds);
    }

    List<String> keysForConversation(UUID conversationId) {
        return attachments.keysForConversation(conversationId);
    }

    List<String> deleteUnclaimedBefore(Instant cutoff) {
        return attachments.deleteUnclaimedBefore(cutoff);
    }

    // ---- 内部 ----

    private String thumbnail(String key, String mime, Images.Size dims, int orientation) throws IOException {
        if (!THUMBNAIL_TYPES.contains(mime) || Images.tooBigToDecode(dims)) {
            return null;
        }
        // 已经够小、方向也正的图不用另存一份
        if (Math.max(dims.width(), dims.height()) <= Images.THUMB && orientation == 1) {
            return null;
        }
        Images.Thumbnail thumb;
        try (InputStream in = storage.open(key)) {
            thumb = Images.thumbnail(in, dims, orientation);
        }
        if (thumb == null) {
            return null;
        }
        var thumbKey = storage.newKey();
        storage.store(thumbKey, new ByteArrayInputStream(thumb.bytes()), MAX_IMAGE_BYTES);
        return thumbKey;
    }

    private Images.Size sizeOf(String key) throws IOException {
        try (InputStream in = storage.open(key)) {
            return Images.size(in);
        }
    }

    private byte[] readHead(String key) throws IOException {
        try (InputStream in = storage.open(key)) {
            return in.readNBytes(HEAD);
        }
    }

    void deleteQuietly(String key, String thumbKey) {
        for (var k : new String[] {key, thumbKey}) {
            if (k == null) {
                continue;
            }
            try {
                storage.delete(k);
            } catch (IOException | RuntimeException e) {
                log.warn("attachment.delete_failed key={}", k);
            }
        }
    }

    private static Attachment view(AttachmentRow row) {
        return new Attachment(row.id(), row.fileName(), row.mimeType(), row.size(), row.width(), row.height(),
            row.image(), row.thumbKey() != null || row.image(), row.durationMs(), row.waveform(), row.videoMs(),
            row.round(), row.version(), row.version() == 1 ? null : row.editedBy(), row.editedAt(), row.compressed(),
            row.originalUntil());
    }

    /** 浏览器录音的几种格式，按文件开头认：webm（Chrome、Edge、安卓）、ogg（Firefox）、mp4（Safari、iPhone） */
    static String sniffAudio(byte[] head) {
        if (head.length >= 4 && (head[0] & 0xff) == 0x1A && (head[1] & 0xff) == 0x45 && (head[2] & 0xff) == 0xDF
            && (head[3] & 0xff) == 0xA3) {
            return "audio/webm";
        }
        if (head.length >= 4 && head[0] == 'O' && head[1] == 'g' && head[2] == 'g' && head[3] == 'S') {
            return "audio/ogg";
        }
        if (head.length >= 8 && head[4] == 'f' && head[5] == 't' && head[6] == 'y' && head[7] == 'p') {
            return "audio/mp4";
        }
        return null;
    }


    /**
     * 视频文件头：webm（浏览器录的、Chrome 导出的），mp4 / mov（手机、浏览器录的 mp4）。
     * mp4 容器里只有声音的（.m4a）算 audio/mp4，还是普通文件卡片
     */
    static String sniffVideo(byte[] head) {
        if (head.length >= 4 && (head[0] & 0xff) == 0x1A && (head[1] & 0xff) == 0x45 && (head[2] & 0xff) == 0xDF
            && (head[3] & 0xff) == 0xA3) {
            return "video/webm";
        }
        if (head.length >= 12 && head[4] == 'f' && head[5] == 't' && head[6] == 'y' && head[7] == 'p') {
            var brand = new String(head, 8, 4, java.nio.charset.StandardCharsets.ISO_8859_1);
            if (brand.equals("qt  ")) {
                return "video/quicktime";
            }
            if (brand.startsWith("M4A") || brand.startsWith("M4B")) {
                return "audio/mp4";
            }
            return "video/mp4";
        }
        return null;
    }

    private static ApiException invalidVoice() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_voice", "The voice message could not be read");
    }

    /** 去掉路径和控制字符，最多 255 个字符。只用来显示和下载时的文件名，硬盘上的名字由服务器生成 */
    static String cleanName(String original) {
        var name = original == null ? "" : original;
        name = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        name = name.replaceAll("[\\p{Cntrl}\\u202A-\\u202E\\u2066-\\u2069]", "").strip();
        if (name.isEmpty()) {
            name = "file";
        }
        return name.length() > 255 ? name.substring(name.length() - 255) : name;
    }

    /** 不是图片时按扩展名给个类型，只用来在页面上选图标；下载时一律当附件下载 */
    static String byExtension(String name) {
        int dot = name.lastIndexOf('.');
        var ext = dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
        return switch (ext) {
            case "pdf" -> "application/pdf";
            case "doc", "docx" -> "application/msword";
            case "xls", "xlsx", "csv" -> "application/vnd.ms-excel";
            case "ppt", "pptx" -> "application/vnd.ms-powerpoint";
            case "zip", "rar", "7z", "gz", "tar" -> "application/zip";
            case "txt", "md", "log" -> "text/plain";
            // 视频只认文件头（sniffVideo）：video/* 会在页面里直接播放，光看扩展名不算
            case "mp4", "mov", "webm" -> "application/octet-stream";
            case "mp3", "wav", "m4a", "ogg" -> "audio/" + (ext.equals("mp3") ? "mpeg" : ext);
            default -> "application/octet-stream";
        };
    }

    static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "file_not_found", "File not found");
    }

    /** 聊天（私聊、小群）不是成员就当它不存在（404）；频道 403，和会话模块一致 */
    /** 聊天不是成员就当它不存在；频道只有团队成员才知道它存在（403），团队外的人也当它不存在（404）。 */
    private ApiException notMember(UUID conversationId, UUID userId, String conversationType) {
        if (!"channel".equals(conversationType) || !access.isTeamMember(conversationId, userId)) {
            return new ApiException(HttpStatus.NOT_FOUND, "conversation_not_found", "Conversation not found");
        }
        return new ApiException(HttpStatus.FORBIDDEN, "not_member", "You are not in this conversation");
    }

    private static ApiException invalidAttachment() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_attachment",
            "Attachments must be your own uploads in this conversation that are not sent yet");
    }
}
