package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.StickerInfo;
import app.chat.conversation.internal.StickerDtos.Pack;
import app.chat.conversation.internal.StickerDtos.Sticker;
import app.chat.conversation.internal.StickerDtos.StickersChanged;
import app.chat.conversation.internal.StickerRepository.PackRow;
import app.chat.identity.UserDirectory;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.image.Gifs;
import app.chat.shared.image.Images;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.NoSuchFileException;
import java.time.Duration;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.multipart.MultipartFile;

/**
 * 自创贴纸：贴纸包谁建的谁管（改名、加删贴纸、排序、删包，别人 403 not_pack_owner），
 * 每个人只看得到自己的包。别人发的贴纸只能收藏那一张（复制进自己的包，像微信、WhatsApp），看不到、加不了他的整个包；
 * 别的公司的贴纸、包一律 404（公司之间隔开，ADR-0025）。以前「添加」过别人整个包的，V59 已经变成各人自己的一份复制。
 * 图片只收 PNG、JPEG、GIF（看文件头；前端做贴纸时已经裁好转成 PNG），重新编码成最长边 512 的 PNG，保留透明、不带元数据。
 * GIF 动图（不止一帧）不重新编码（会丢掉动画），原样存成 .gif，只去掉注释等元数据（{@link Gifs}）；前端做动图贴纸时也不裁、不加白边。
 * 包变了推 stickers.changed 给面板里有这个包的人，前端重新拉。
 * 日志只记 id 和大小，不记文件名、包名和图片内容。
 */
@Service
class StickerService {

    private static final Logger log = LoggerFactory.getLogger(StickerService.class);

    /** 上传的文件最大 5 MB */
    static final long MAX_BYTES = 5L * 1024 * 1024;
    /** 存下来的贴纸最长边 */
    static final int SIDE = 512;
    /** 一个包最多几张（和 Telegram 的静态贴纸包一样） */
    static final int MAX_STICKERS = 120;
    /** 一个人最多建几个包 */
    static final int MAX_OWNED = 50;
    /** 一个人的面板里最多几个包 */
    static final int MAX_ADDED = 200;
    /** 每人每小时最多传几张 */
    static final int UPLOADS_PER_HOUR = 200;
    private static final Set<String> TYPES = Set.of("image/png", "image/jpeg", "image/gif");

    private final StickerRepository rows;
    private final StickerStorage storage;
    private final RateLimiter limiter;
    private final EventPusher pusher;
    private final TransactionTemplate tx;
    private final UserDirectory users;

    StickerService(StickerRepository rows, StickerStorage storage, RateLimiter limiter, EventPusher pusher,
                   TransactionTemplate tx, UserDirectory users) {
        this.rows = rows;
        this.storage = storage;
        this.limiter = limiter;
        this.pusher = pusher;
        this.tx = tx;
        this.users = users;
    }

    /** 我面板里的包，按我排的顺序，每个包带全部贴纸。 */
    List<Pack> mine(UUID userId) {
        var packs = rows.myPacks(userId);
        var stickers = rows.stickers(packs.stream().map(PackRow::id).toList());
        return packs.stream().map(p -> view(p, userId, true, stickers.get(p.id()))).toList();
    }

    /**
     * 我自己的一个包。别人的包看不到（像微信：别人发的贴纸只能收藏那一张，看不到他的包），
     * 没有这个包、不是我的 404 sticker_pack_not_found。
     */
    Pack get(UUID packId, UUID userId) {
        var pack = rows.findPack(packId).filter(p -> p.ownerId().equals(userId))
            .orElseThrow(StickerService::packNotFound);
        return view(pack, userId, rows.isAdded(userId, packId), rows.stickers(List.of(packId)).get(packId));
    }

    /** 建一个空包，自动加到我的面板最后面。建太多 409 too_many_packs。 */
    Pack create(UUID userId, String name) {
        var clean = name(name);
        var id = UUID.randomUUID();
        tx.executeWithoutResult(status -> insertPack(id, userId, clean));
        log.info("sticker_pack.created pack={}", id);
        pushMine(userId);
        return get(id, userId);
    }

    /**
     * 收藏别人发的一张贴纸：复制一份进我自己的包（packId），没给包就用 packName 新建一个。图片文件共用，不再存一份。
     * 以后原来那张被删、改表情，我这份都不变。我的包里已经有同一张图就直接返回那张，不再复制。
     * 没有这张贴纸、别的公司的 404 sticker_not_found；包不是我的 403 not_pack_owner；包满了 409 pack_full。
     */
    Sticker save(UUID stickerId, UUID userId, UUID packId, String packName) {
        var source = rows.findSticker(stickerId)
            .filter(found -> rows.findPack(found.packId())
                .map(pack -> users.sameCompany(pack.ownerId(), userId)).orElse(false))
            .orElseThrow(StickerService::stickerNotFound);
        var existing = rows.findOwnedByFile(userId, source.fileKey());
        if (existing.isPresent()) {
            return Sticker.of(existing.get());
        }
        var newPack = packId == null ? UUID.randomUUID() : null;
        var clean = packId == null ? name(packName) : null;
        var id = UUID.randomUUID();
        var target = tx.execute(status -> {
            if (newPack != null) {
                insertPack(newPack, userId, clean);
            } else {
                requireOwner(packId, userId);
            }
            var into = newPack != null ? newPack : packId;
            rows.lockPack(into);
            if (rows.stickerCount(into) >= MAX_STICKERS) {
                throw new ApiException(HttpStatus.CONFLICT, "pack_full", "A pack holds at most 120 stickers");
            }
            rows.insertSticker(id, into, source.fileKey(), source.emoji(), source.width(), source.height());
            rows.touchPack(into);
            return into;
        });
        log.info("sticker.saved from={} pack={} sticker={}", stickerId, target, id);
        if (newPack != null) {
            pushMine(userId);
        } else {
            pushPack(target);
        }
        return Sticker.of(rows.findSticker(id).orElseThrow());
    }

    /** 在事务里建包并放进我的面板；建太多、面板满了 409 too_many_packs */
    private void insertPack(UUID id, UUID userId, String name) {
        if (rows.ownedPackCount(userId) >= MAX_OWNED) {
            throw new ApiException(HttpStatus.CONFLICT, "too_many_packs", "You can create at most 50 sticker packs");
        }
        requireRoomInPanel(userId);
        rows.insertPack(id, userId, name);
        rows.addToUser(userId, id);
    }

    Pack rename(UUID packId, UUID userId, String name) {
        var clean = name(name);
        tx.executeWithoutResult(status -> {
            var pack = requireOwner(packId, userId);
            if (!pack.name().equals(clean)) {
                rows.renamePack(packId, clean);
            }
        });
        pushPack(packId);
        return get(packId, userId);
    }

    /** 删包：所有人的面板里都没了；已经发出去的贴纸消息照样显示。 */
    void delete(UUID packId, UUID userId) {
        var holders = tx.execute(status -> {
            requireOwner(packId, userId);
            var who = rows.holders(packId);
            rows.deletePack(packId);
            return who;
        });
        log.info("sticker_pack.deleted pack={}", packId);
        push(holders, packId);
    }

    /**
     * 往包里加一张贴纸（加在最后）。超过 5 MB 413 file_too_large；不是 PNG / JPEG / GIF 或解不开 400 invalid_image；
     * 包满了 409 pack_full；一小时传太多 429。
     */
    Sticker addSticker(UUID packId, UUID userId, MultipartFile file, String emoji) {
        requireOwner(packId, userId);
        long wait = limiter.acquire("sticker:" + userId, UPLOADS_PER_HOUR, Duration.ofHours(1));
        if (wait > 0) {
            throw ApiException.tooManyAttempts(wait);
        }
        var image = reencode(read(file));
        var key = StickerStorage.newKey(image.gif());
        try {
            storage.put(key, image.bytes());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        var id = UUID.randomUUID();
        try {
            tx.executeWithoutResult(status -> {
                requireOwner(packId, userId);
                rows.lockPack(packId);
                if (rows.stickerCount(packId) >= MAX_STICKERS) {
                    throw new ApiException(HttpStatus.CONFLICT, "pack_full", "A pack holds at most 120 stickers");
                }
                rows.insertSticker(id, packId, key, emoji(emoji), image.width(), image.height());
                rows.touchPack(packId);
            });
        } catch (RuntimeException e) {
            deleteQuietly(key);
            throw e;
        }
        log.info("sticker.added pack={} sticker={} bytes={}", packId, id, image.bytes().length);
        pushPack(packId);
        return Sticker.of(rows.findSticker(id).orElseThrow());
    }

    Sticker setEmoji(UUID stickerId, UUID userId, String emoji) {
        var sticker = rows.findSticker(stickerId).orElseThrow(StickerService::stickerNotFound);
        requireOwner(sticker.packId(), userId);
        rows.setEmoji(stickerId, emoji(emoji));
        pushPack(sticker.packId());
        return Sticker.of(rows.findSticker(stickerId).orElseThrow(StickerService::stickerNotFound));
    }

    /** 从包里删掉一张贴纸。图片文件留着，发出去的消息还要显示。 */
    void deleteSticker(UUID stickerId, UUID userId) {
        var sticker = rows.findSticker(stickerId).orElseThrow(StickerService::stickerNotFound);
        tx.executeWithoutResult(status -> {
            requireOwner(sticker.packId(), userId);
            rows.deleteSticker(stickerId);
            rows.touchPack(sticker.packId());
        });
        pushPack(sticker.packId());
    }

    /** 包里贴纸的新顺序：要正好是包里全部的贴纸，否则 400 invalid_order。 */
    Pack reorderStickers(UUID packId, UUID userId, List<UUID> ids) {
        tx.executeWithoutResult(status -> {
            requireOwner(packId, userId);
            rows.lockPack(packId);
            requireSameSet(rows.stickerIds(packId), ids);
            rows.setStickerOrder(packId, ids);
        });
        pushPack(packId);
        return get(packId, userId);
    }

    /** 我面板里包的新顺序：要正好是面板里全部的包，否则 400 invalid_order。 */
    void reorderMine(UUID userId, List<UUID> ids) {
        tx.executeWithoutResult(status -> {
            requireSameSet(rows.myPackIds(userId), ids);
            rows.setMyOrder(userId, ids);
        });
        pushMine(userId);
    }

    /** 贴纸图片。地址不对或文件不在 404 sticker_not_found。 */
    InputStream open(String key) {
        if (!StickerStorage.validKey(key)) {
            throw stickerNotFound();
        }
        try {
            return storage.open(key);
        } catch (NoSuchFileException e) {
            throw stickerNotFound();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** 发贴纸消息时用：贴纸现在的样子。没有这张贴纸（删了）、别的公司的贴纸 400 invalid_sticker。 */
    StickerInfo forMessage(UUID stickerId, UUID senderId) {
        var row = rows.findSticker(stickerId)
            .filter(found -> rows.findPack(found.packId())
                .map(pack -> users.sameCompany(pack.ownerId(), senderId)).orElse(false))
            .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "invalid_sticker",
                "This sticker no longer exists"));
        return new StickerInfo(row.id(), row.packId(), StickerStorage.url(row.fileKey()), row.width(), row.height(),
            row.emoji());
    }

    // ---- 内部 ----

    private Pack view(PackRow pack, UUID userId, boolean added, List<StickerRepository.StickerRow> stickers) {
        return new Pack(pack.id(), pack.name(), pack.ownerId(), pack.ownerId().equals(userId), added,
            stickers == null ? List.of() : stickers.stream().map(Sticker::of).toList());
    }

    /**
     * 包不存在、别的公司的 404；同公司别人的包 403 not_pack_owner
     * （别人发的贴纸带着 packId，知道有这个包不算泄露；只是不给看里面有什么）。
     */
    private PackRow requireOwner(UUID packId, UUID userId) {
        var pack = rows.findPack(packId)
            .filter(found -> found.ownerId().equals(userId) || users.sameCompany(found.ownerId(), userId))
            .orElseThrow(StickerService::packNotFound);
        if (!pack.ownerId().equals(userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not_pack_owner", "Only the pack's creator can change it");
        }
        return pack;
    }

    private void requireRoomInPanel(UUID userId) {
        if (rows.myPackCount(userId) >= MAX_ADDED) {
            throw new ApiException(HttpStatus.CONFLICT, "too_many_packs", "Your sticker panel is full");
        }
    }

    private static void requireSameSet(List<UUID> current, List<UUID> wanted) {
        if (wanted.size() != current.size() || !new HashSet<>(current).equals(new LinkedHashSet<>(wanted))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_order", "List every item exactly once");
        }
    }

    private void pushMine(UUID userId) {
        push(List.of(userId), null);
    }

    private void pushPack(UUID packId) {
        push(rows.holders(packId), packId);
    }

    private void push(Collection<UUID> users, UUID packId) {
        if (!users.isEmpty()) {
            pusher.push(users, RealtimeEvent.of("stickers.changed", null, null, new StickersChanged(packId)));
        }
    }

    private static String name(String name) {
        var clean = name == null ? "" : name.strip();
        if (clean.isEmpty()) {
            throw ApiException.invalidField("name", "required", "A sticker pack needs a name");
        }
        if (clean.length() > 64) {
            throw ApiException.invalidField("name", "length", "Names are at most 64 characters");
        }
        return clean;
    }

    private static String emoji(String emoji) {
        if (emoji == null || emoji.isBlank()) {
            return null;
        }
        var clean = emoji.strip();
        if (clean.length() > 16) {
            throw ApiException.invalidField("emoji", "length", "At most a few emoji");
        }
        return clean;
    }

    private void deleteQuietly(String key) {
        try {
            storage.delete(key);
        } catch (IOException | RuntimeException e) {
            log.warn("sticker.delete_failed key={}", key);
        }
    }

    /** 读进内存，最多 5 MB（多一个字节就 413）。 */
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

    /** 存下来的贴纸图片：gif 为 true 时是动图，不然是 PNG */
    private record Stored(byte[] bytes, int width, int height, boolean gif) {
    }

    private static Stored reencode(byte[] bytes) {
        var mime = Images.sniff(bytes, bytes.length);
        if (mime == null || !TYPES.contains(mime)) {
            throw invalidImage();
        }
        try {
            var size = Images.size(new ByteArrayInputStream(bytes));
            if (mime.equals("image/gif")) {
                var gif = Gifs.clean(bytes);
                if (gif.frames() > 1) {
                    if (Images.tooBigToDecode(size)) {
                        throw new IllegalArgumentException("image size unknown or too large");
                    }
                    return new Stored(gif.bytes(), gif.width(), gif.height(), true);
                }
            }
            var png = Images.stickerPng(new ByteArrayInputStream(bytes), size, SIDE);
            return new Stored(png.png(), png.width(), png.height(), false);
        } catch (IOException | RuntimeException e) {
            log.info("sticker.not_an_image bytes={}", bytes.length);
            throw invalidImage();
        }
    }

    private static ApiException invalidImage() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_image", "The sticker must be a PNG, JPEG or GIF image");
    }

    private static ApiException tooLarge() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "The picture can be at most 5 MB");
    }

    private static ApiException packNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "sticker_pack_not_found", "Sticker pack not found");
    }

    private static ApiException stickerNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "sticker_not_found", "Sticker not found");
    }
}
