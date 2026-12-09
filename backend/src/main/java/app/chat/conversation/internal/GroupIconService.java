package app.chat.conversation.internal;

import app.chat.conversation.ChannelEvents;
import app.chat.team.TeamEvents;
import app.chat.conversation.internal.ConversationDtos.IconChanged;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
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
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/**
 * 小群、频道、话题的图片图标：成员才能看。小群里成员能换、能删（群锁定了只有群主和管理员）；
 * 频道和话题只有能管它的人能换、能删（频道的建立人、负责人；话题再加上开话题的人），别人 403。
 * 规矩和头像照片一样：只认 JPEG 和 PNG（看文件头），重新编码成 256×256 的 JPEG，不带任何元数据；换了、删了在事务提交后才删旧文件。
 * 私聊没有图标：400 not_a_group；不是成员 404（ADR-0010）。频道、话题、团队删掉时图标文件跟着删。
 * 日志只记会话 id 和大小，不记文件名和图片内容。
 */
@Service
class GroupIconService {

    private static final Logger log = LoggerFactory.getLogger(GroupIconService.class);

    /** 上传的文件最大 10 MB */
    static final long MAX_BYTES = 10L * 1024 * 1024;
    /** 每人每小时最多换几次群图标 */
    static final int UPLOADS_PER_HOUR = 20;
    /** 存下来的图标边长 */
    static final int SIDE = 256;
    private static final Set<String> TYPES = Set.of("image/jpeg", "image/png");
    private static final Pattern VERSION = Pattern.compile("[0-9a-f]{10}");

    private final ConversationService conversations;
    private final ConversationRepository rows;
    private final GroupIconStorage storage;
    private final RateLimiter limiter;
    private final EventPusher pusher;
    private final TransactionTemplate tx;

    GroupIconService(ConversationService conversations, ConversationRepository rows, GroupIconStorage storage,
                     RateLimiter limiter, EventPusher pusher, TransactionTemplate tx) {
        this.conversations = conversations;
        this.rows = rows;
        this.storage = storage;
        this.limiter = limiter;
        this.pusher = pusher;
        this.tx = tx;
    }

    /**
     * 换群图标，返回新地址。超过 10 MB：413 file_too_large；不是 JPEG / PNG 或解不开：400 invalid_image；
     * 一小时换太多次：429。成功后给所有成员推 conversation.icon。
     */
    String upload(UUID conversationId, UUID userId, MultipartFile file) {
        requireIconEditor(conversationId, userId);
        long wait = limiter.acquire("groupicon:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        var jpeg = reencode(read(file));
        var key = GroupIconStorage.newKey(conversationId);
        try {
            storage.put(key, jpeg);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        try {
            tx.executeWithoutResult(status -> replace(conversationId, userId, key));
        } catch (RuntimeException e) {
            deleteQuietly(key);
            throw e;
        }
        log.info("group_icon.uploaded conversation={} bytes={}", conversationId, jpeg.length);
        return GroupIconStorage.url(conversationId, key);
    }

    /** 删掉群图标，退回成员头像拼起来的样子。本来就没有也算成功。 */
    void delete(UUID conversationId, UUID userId) {
        requireIconEditor(conversationId, userId);
        tx.executeWithoutResult(status -> replace(conversationId, userId, null));
        log.info("group_icon.deleted conversation={}", conversationId);
    }

    /** 打开群现在的图标。不是成员 404；版本不是现在的、没有图标、写错格式：404 icon_not_found。 */
    InputStream open(UUID conversationId, UUID userId, String version) {
        requireIconHolder(conversationId, userId);
        var key = rows.iconKey(conversationId);
        if (!VERSION.matcher(version).matches() || !version.equals(GroupIconStorage.version(key))) {
            throw notFound();
        }
        try {
            return storage.open(key);
        } catch (NoSuchFileException e) {
            // 刚好同时被换掉或删掉了
            throw notFound();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    // ---- 内部 ----

    /** 不是成员 404；私聊 400 not_a_group（小群、频道、话题才有图标）。 */
    private ConversationRepository.ConversationRow requireIconHolder(UUID conversationId, UUID userId) {
        var row = conversations.requireMember(conversationId, userId);
        if (!"group".equals(row.type()) && !row.isChannel()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_group", "Only groups, channels and topics have an icon");
        }
        return row;
    }

    /** 换、删图标：小群锁定了只有群主和管理员；频道、话题只有能管它的人（403）。 */
    private void requireIconEditor(UUID conversationId, UUID userId) {
        var row = requireIconHolder(conversationId, userId);
        if (row.isChannel()) {
            conversations.requireChannelManager(row, userId);
        } else {
            ConversationService.requireGroupEditor(row, userId);
        }
    }

    /** 群解散：图标文件在事务提交后删掉。 */
    @EventListener
    void on(ChannelEvents.ChatDeleted event) {
        deleteIconOf(event.conversationId());
    }

    /** 频道、话题删掉（删频道时它的话题各发一个）：图标文件在事务提交后删掉。 */
    @EventListener
    void on(ChannelEvents.ChannelDeleted event) {
        deleteIconOf(event.conversationId());
    }

    /** 团队马上要删（频道还在库里）：所有频道、话题的图标文件在事务提交后删掉。 */
    @EventListener
    void on(TeamEvents.TeamDeleted event) {
        rows.iconKeysOfTeam(event.teamId()).forEach(this::deleteAfterCommit);
    }

    private void deleteIconOf(UUID conversationId) {
        var key = rows.iconKey(conversationId);
        if (key != null) {
            deleteAfterCommit(key);
        }
    }

    /** 在事务里换掉 icon_key（null 是删掉），旧文件事务提交后再删，变了就推给所有成员。 */
    private void replace(UUID conversationId, UUID userId, String key) {
        // 换的时候人可能刚被移出群：锁行之后再确认一次还是成员
        var old = rows.replaceIconKey(conversationId, key);
        if (old != null && !old.equals(key)) {
            deleteAfterCommit(old);
        }
        if (old == null && key == null) {
            return;
        }
        var members = rows.memberIds(conversationId);
        if (!members.contains(userId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "conversation_not_found", "Conversation not found");
        }
        pusher.push(members, RealtimeEvent.of("conversation.icon", conversationId, null,
            new IconChanged(GroupIconStorage.url(conversationId, key))));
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
            log.warn("group_icon.delete_failed key={}", key);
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
            log.info("group_icon.not_an_image bytes={}", bytes.length);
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
