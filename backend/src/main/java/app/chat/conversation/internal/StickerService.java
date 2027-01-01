package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.StickerInfo;
import app.chat.conversation.internal.StickerDtos.AudienceOptions;
import app.chat.conversation.internal.StickerDtos.AudienceView;
import app.chat.conversation.internal.StickerDtos.CompanyPack;
import app.chat.conversation.internal.StickerDtos.DepartmentOption;
import app.chat.conversation.internal.StickerDtos.Person;
import app.chat.conversation.internal.StickerDtos.TeamOption;
import app.chat.conversation.internal.StickerDtos.Sticker;
import app.chat.conversation.internal.StickerDtos.StickersChanged;
import app.chat.conversation.internal.StickerDtos.StickersResponse;
import app.chat.conversation.internal.StickerRepository.Audience;
import app.chat.conversation.internal.StickerRepository.PackRow;
import app.chat.identity.Department;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.image.Gifs;
import app.chat.shared.image.Images;
import app.chat.shared.ratelimit.RateLimiter;
import app.chat.shared.web.ApiException;
import app.chat.team.TeamMembership;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.NoSuchFileException;
import java.time.Duration;
import java.util.ArrayList;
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
 * 贴纸（ADR-0032）。两种：
 * <ul>
 *   <li>收藏：每个人一个，不分包，只有自己看得到。新加的放最前面。选图片上传，或者收藏聊天里别人发的那一张（复制一份，图片共用）。</li>
 *   <li>公司贴纸包：贴纸编辑（管理员指定）和公司管理员建包、传图、排序、删除；新包是草稿，发布了才看得到。建的人删了包还在。
 *       每个包选给谁用：全公司，或者选的人、部门、团队（按当前成员算）；能用的人面板里自动有（可以各自隐藏），
 *       没选上的人看到别人发的照样能看、能收藏那一张。编辑和管理员什么包都看得到。</li>
 * </ul>
 * 权限：别的公司的、别人的收藏、没发布的公司包（我又不是编辑）一律 404；看得到但不能改的（发布了的公司包）403 not_sticker_editor。
 * 图片只收 PNG、JPEG、GIF（看文件头），重新编码成最长边 512 的 PNG，保留透明、不带元数据。
 * GIF 动图（不止一帧）不重新编码（会丢掉动画），原样存成 .gif，只去掉注释等元数据（{@link Gifs}）。
 * 有变化推 stickers.changed：收藏只推给自己，公司贴纸推给全公司，前端重新拉。
 * 日志只记 id 和大小，不记文件名、包名和图片内容。
 */
@Service
class StickerService {

    private static final Logger log = LoggerFactory.getLogger(StickerService.class);

    /** 上传的文件最大 5 MB */
    static final long MAX_BYTES = 5L * 1024 * 1024;
    /** 存下来的贴纸最长边 */
    static final int SIDE = 512;
    /** 收藏最多几张 */
    static final int MAX_FAVORITES = 300;
    /** 一个公司包最多几张（和 Telegram 的静态贴纸包一样） */
    static final int MAX_STICKERS = 120;
    /** 一家公司最多几个公司包 */
    static final int MAX_COMPANY_PACKS = 100;
    /** 每人每小时最多传几张 */
    static final int UPLOADS_PER_HOUR = 200;
    private static final Set<String> TYPES = Set.of("image/png", "image/jpeg", "image/gif");

    private final StickerRepository rows;
    private final StickerStorage storage;
    private final RateLimiter limiter;
    private final EventPusher pusher;
    private final TransactionTemplate tx;
    private final UserDirectory users;
    private final TeamMembership teams;
    private final StickerViews views;

    StickerService(StickerRepository rows, StickerStorage storage, RateLimiter limiter, EventPusher pusher,
                   TransactionTemplate tx, UserDirectory users, TeamMembership teams, StickerViews views) {
        this.views = views;
        this.teams = teams;
        this.rows = rows;
        this.storage = storage;
        this.limiter = limiter;
        this.pusher = pusher;
        this.tx = tx;
        this.users = users;
    }

    /** 我的收藏和我能用的公司贴纸包（编辑和管理员连草稿、没选给自己的一起，还带着选给了谁）。 */
    StickersResponse mine(UUID userId) {
        var me = viewer(userId);
        var all = rows.companyPacks(me.company(), me.canEdit());
        var audiences = rows.audiences(all.stream().filter(p -> !p.everyone()).map(PackRow::id).toList());
        var packs = all.stream().filter(p -> me.canEdit() || me.within(p, audiences.get(p.id()))).toList();
        var favorites = rows.findFavorites(userId);
        var ids = new ArrayList<>(packs.stream().map(PackRow::id).toList());
        favorites.ifPresent(f -> ids.add(f.id()));
        var stickers = rows.stickers(ids);
        var hidden = rows.hiddenPacks(userId);
        var companyPacks = packs.stream()
            .map(p -> companyPack(p, hidden.contains(p.id()), me.canEdit() ? audiences.get(p.id()) : null, me.canEdit(),
                stickers.getOrDefault(p.id(), List.of())))
            .toList();
        var mine = favorites.map(f -> stickers.getOrDefault(f.id(), List.of()).stream().map(Sticker::of).toList())
            .orElse(List.of());
        return new StickersResponse(mine, companyPacks, me.canEdit());
    }

    // ---- 收藏 ----

    /** 传一张图进我的收藏（放最前面）。收藏满了 409 favorites_full；图片的问题见 {@link #store}。 */
    Sticker addFavorite(UUID userId, MultipartFile file) {
        var stored = store(userId, file);
        var id = UUID.randomUUID();
        UUID packId;
        try {
            packId = tx.execute(status -> {
                var favorites = rows.ensureFavorites(userId);
                rows.lockPack(favorites);
                requireFavoritesRoom(favorites);
                rows.insertSticker(id, favorites, stored.key(), null, stored.width(), stored.height(), true);
                rows.touchPack(favorites);
                return favorites;
            });
        } catch (RuntimeException e) {
            deleteQuietly(stored.key());
            throw e;
        }
        log.info("sticker.favorited sticker={} bytes={}", id, stored.bytes());
        push(List.of(userId), packId);
        return Sticker.of(rows.findSticker(id).orElseThrow());
    }

    /**
     * 收藏聊天里看到的一张贴纸（别人收藏里的、公司包里的都行）：复制一份放到我的收藏最前面，图片文件共用。
     * 以后原来那张被删，我这份不变。收藏里已经有同一张图就直接返回那张。
     * 没有这张贴纸、我看不到的（别的公司、没发布的公司包）404 sticker_not_found；收藏满了 409 favorites_full。
     */
    Sticker save(UUID stickerId, UUID userId) {
        var source = rows.findSticker(stickerId)
            .filter(found -> rows.findPack(found.packId()).map(pack -> canSave(pack, userId)).orElse(false))
            .orElseThrow(StickerService::stickerNotFound);
        var existing = rows.findFavorites(userId).flatMap(f -> rows.findInPackByFile(f.id(), source.fileKey()));
        if (existing.isPresent()) {
            return Sticker.of(existing.get());
        }
        var id = UUID.randomUUID();
        var packId = tx.execute(status -> {
            var favorites = rows.ensureFavorites(userId);
            rows.lockPack(favorites);
            var again = rows.findInPackByFile(favorites, source.fileKey());
            if (again.isPresent()) {
                return null;
            }
            requireFavoritesRoom(favorites);
            rows.insertSticker(id, favorites, source.fileKey(), source.emoji(), source.width(), source.height(), true);
            rows.touchPack(favorites);
            return favorites;
        });
        if (packId == null) {
            return Sticker.of(rows.findFavorites(userId).flatMap(f -> rows.findInPackByFile(f.id(), source.fileKey()))
                .orElseThrow());
        }
        log.info("sticker.saved from={} sticker={}", stickerId, id);
        push(List.of(userId), packId);
        return Sticker.of(rows.findSticker(id).orElseThrow());
    }

    // ---- 包里的贴纸（收藏和公司包共用） ----

    /** 往公司包里加一张（放最后面）。收藏用 {@link #addFavorite}。包满了 409 pack_full。 */
    Sticker addToCompanyPack(UUID packId, UUID userId, MultipartFile file) {
        var pack = requireCompanyEditable(packId, userId);
        var stored = store(userId, file);
        var id = UUID.randomUUID();
        try {
            tx.executeWithoutResult(status -> {
                rows.lockPack(packId);
                if (rows.findPack(packId).isEmpty()) {
                    throw packNotFound();
                }
                if (rows.stickerCount(packId) >= MAX_STICKERS) {
                    throw new ApiException(HttpStatus.CONFLICT, "pack_full", "A pack holds at most 120 stickers");
                }
                rows.insertSticker(id, packId, stored.key(), null, stored.width(), stored.height(), false);
                rows.touchPack(packId);
            });
        } catch (RuntimeException e) {
            deleteQuietly(stored.key());
            throw e;
        }
        log.info("sticker.added pack={} sticker={} bytes={} by={}", packId, id, stored.bytes(), userId);
        pushPack(pack, userId);
        return Sticker.of(rows.findSticker(id).orElseThrow());
    }

    /** 包里贴纸的新顺序：要正好是包里全部的贴纸，否则 400 invalid_order。 */
    List<Sticker> reorderStickers(UUID packId, UUID userId, List<UUID> ids) {
        var pack = requireEditable(packId, userId);
        tx.executeWithoutResult(status -> {
            rows.lockPack(packId);
            requireSameSet(rows.stickerIds(packId), ids);
            rows.setStickerOrder(packId, ids);
            rows.touchPack(packId);
        });
        pushPack(pack, userId);
        return rows.stickersOf(packId).stream().map(Sticker::of).toList();
    }

    /**
     * 删掉包里选中的贴纸。都要是这个包里的，否则 400 invalid_stickers（一张都不删）。
     * 图片文件留着：发出去的消息、别人收藏的那份还要显示。
     */
    void deleteStickers(UUID packId, UUID userId, List<UUID> ids) {
        var pack = requireEditable(packId, userId);
        var wanted = new LinkedHashSet<>(ids);
        tx.executeWithoutResult(status -> {
            rows.lockPack(packId);
            if (!new HashSet<>(rows.stickerIds(packId)).containsAll(wanted)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_stickers", "Some stickers aren't in this pack");
            }
            rows.deleteStickers(packId, wanted);
            rows.touchPack(packId);
        });
        log.info("sticker.deleted pack={} count={} by={}", packId, wanted.size(), userId);
        pushPack(pack, userId);
    }

    // ---- 公司贴纸包 ----

    /** 建一个公司包（草稿，放最后面）。不是编辑 403 not_sticker_editor；太多 409 too_many_packs。 */
    CompanyPack createCompanyPack(UUID userId, String name) {
        requireCanEdit(userId);
        var clean = name(name);
        var company = companyOf(userId);
        var id = UUID.randomUUID();
        tx.executeWithoutResult(status -> {
            // 同一家公司的包一个一个建，数量不会超
            rows.lockCompanyPacks(company);
            if (rows.companyPackCount(company) >= MAX_COMPANY_PACKS) {
                throw new ApiException(HttpStatus.CONFLICT, "too_many_packs", "A company has at most 100 sticker packs");
            }
            rows.insertCompanyPack(id, company, userId, clean);
        });
        log.info("sticker_pack.created pack={} by={}", id, userId);
        pushCompany(userId, null);
        return companyPack(id, userId);
    }

    /** 改名、发布、改回草稿、换「谁能用」。选的人、部门、团队不是本公司的 400 invalid_audience。 */
    CompanyPack updateCompanyPack(UUID packId, UUID userId, String name, Boolean published, Boolean everyone,
                                  AudienceView audience) {
        var pack = requireCompanyEditable(packId, userId);
        var clean = name == null ? null : name(name);
        var chosen = everyone == null || everyone ? Audience.none() : checkAudience(userId, audience);
        tx.executeWithoutResult(status -> {
            if (everyone != null) {
                rows.setAudience(packId, everyone, chosen);
            }
            if (clean != null && !clean.equals(pack.name())) {
                rows.renamePack(packId, clean);
            }
            if (published != null && published != pack.published()) {
                rows.setPublished(packId, published);
            }
        });
        if (published != null && published != pack.published()) {
            log.info("sticker_pack.{} pack={} by={}", published ? "published" : "unpublished", packId, userId);
        }
        if (everyone != null) {
            log.info("sticker_pack.audience pack={} everyone={} people={} departments={} teams={} by={}", packId, everyone,
                chosen.users().size(), chosen.departments().size(), chosen.teams().size(), userId);
        }
        pushPack(pack, userId);
        return companyPack(packId, userId);
    }

    /** 删公司包：全公司的面板里都没了；已经发出去的贴纸、大家收藏的那份照样显示。 */
    void deleteCompanyPack(UUID packId, UUID userId) {
        var pack = requireCompanyEditable(packId, userId);
        rows.deletePack(packId);
        log.info("sticker_pack.deleted pack={} by={}", packId, userId);
        pushPack(pack, userId);
    }

    /** 公司包的新顺序：要正好是公司全部的包（连草稿），否则 400 invalid_order。 */
    void reorderCompanyPacks(UUID userId, List<UUID> ids) {
        requireCanEdit(userId);
        var company = companyOf(userId);
        tx.executeWithoutResult(status -> {
            rows.lockCompanyPacks(company);
            requireSameSet(rows.companyPackIds(company), ids);
            rows.setCompanyOrder(company, ids);
        });
        pushCompany(userId, null);
    }

    /** 在我的面板里隐藏或重新显示一个发布了的公司包，只影响我自己。 */
    void setHidden(UUID packId, UUID userId, boolean hidden) {
        var pack = rows.findPack(packId).filter(p -> p.company() && p.published() && canUse(p, userId))
            .orElseThrow(StickerService::packNotFound);
        rows.setHidden(userId, pack.id(), hidden);
        push(List.of(userId), packId);
    }

    /** 选「谁能用」时的名单（编辑和管理员）：公司里在职的人、有人的部门、所有团队，都按名字排。 */
    AudienceOptions audienceOptions(UUID userId) {
        requireCanEdit(userId);
        var people = users.findAll(users.colleagueIds(userId)).values().stream()
            .sorted(java.util.Comparator.comparing(UserSummary::displayName, String.CASE_INSENSITIVE_ORDER))
            .toList();
        var departments = new java.util.LinkedHashMap<UUID, DepartmentOption>();
        people.stream().flatMap(u -> u.departments().stream())
            .sorted(java.util.Comparator.comparing(d -> d.nameZh() == null ? "" : d.nameZh()))
            .forEach(d -> departments.putIfAbsent(d.id(), new DepartmentOption(d.id(), d.nameZh(), d.nameEn())));
        var teamOptions = teams.companyTeams(companyOf(userId)).entrySet().stream()
            .map(e -> new TeamOption(e.getKey(), e.getValue())).toList();
        return new AudienceOptions(
            people.stream().map(u -> new Person(u.id(), u.displayName(), u.avatarUrl(),
                u.department() == null ? null : u.department().id())).toList(),
            List.copyOf(departments.values()), teamOptions);
    }

    // ---- 贴纸编辑（管理员管） ----

    /** 管理员看自己公司的贴纸编辑。不是管理员 403 forbidden。 */
    List<UUID> editors(UUID adminId) {
        requireAdmin(adminId);
        return rows.editors(companyOf(adminId));
    }

    /** 设成或取消贴纸编辑。不是同一家公司的在职同事 404 user_not_found。 */
    void setEditor(UUID adminId, UUID userId, boolean editor) {
        requireAdmin(adminId);
        if (users.colleaguesAmong(adminId, List.of(userId)).isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "user_not_found", "User not found");
        }
        var company = companyOf(adminId);
        var changed = editor ? rows.addEditor(company, userId, adminId) : rows.removeEditor(company, userId);
        if (changed) {
            log.info("sticker_editor.{} user={} by={}", editor ? "added" : "removed", userId, adminId);
            push(List.of(userId), null);
        }
    }

    // ---- 图片和发消息 ----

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

    /** 一张小图。image 是 null 时用原图：settled 为 true 是以后也用原图，false 是还没做好 */
    record View(InputStream image, boolean settled) {
    }

    /** 贴纸的小图（{@link StickerViews}），size 是 panel 或 chat。地址不对 404 sticker_not_found。 */
    View openView(String key, String size) {
        var wanted = StickerViews.Size.of(size);
        if (wanted == null || !StickerStorage.validKey(key)) {
            throw stickerNotFound();
        }
        long bytes = storage.viewSize(key, wanted);
        if (bytes <= 0) {
            return new View(null, bytes == 0);
        }
        try {
            return new View(storage.openView(key, wanted), true);
        } catch (IOException e) {
            return new View(null, false);
        }
    }

    /** 发贴纸消息时用：贴纸现在的样子。没有这张贴纸（删了）、我用不了的 400 invalid_sticker。 */
    StickerInfo forMessage(UUID stickerId, UUID senderId) {
        var row = rows.findSticker(stickerId)
            .filter(found -> rows.findPack(found.packId()).map(pack -> canUse(pack, senderId)).orElse(false))
            .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "invalid_sticker",
                "This sticker no longer exists"));
        return new StickerInfo(row.id(), row.packId(), StickerStorage.url(row.fileKey()), row.width(), row.height(),
            row.emoji());
    }

    // ---- 内部 ----

    /**
     * 这个包里的贴纸我能不能直接用（面板里有、能发出去）：自己的收藏、同公司别人的收藏（他发过的大家都能转着用）；
     * 公司包要是我公司的、发布了、选给了我（编辑和管理员什么包都能用，连草稿）。
     */
    private boolean canUse(PackRow pack, UUID userId) {
        if (!pack.company()) {
            return pack.ownerId().equals(userId) || users.sameCompany(pack.ownerId(), userId);
        }
        var me = viewer(userId);
        if (!pack.companyId().equals(me.company())) {
            return false;
        }
        return me.canEdit() || (pack.published() && me.within(pack, rows.audiences(List.of(pack.id())).get(pack.id())));
    }

    /** 能不能收藏这个包里的一张：比 canUse 宽，公司包发布了就行（没选上的人看到别人发的也能收藏那一张） */
    private boolean canSave(PackRow pack, UUID userId) {
        if (!pack.company()) {
            return canUse(pack, userId);
        }
        return pack.companyId().equals(companyOf(userId)) && (pack.published() || canEdit(userId));
    }

    /** 看的人：公司、部门、在哪些团队（判断选没选给他）、能不能管公司贴纸 */
    private record Viewer(UUID id, UUID company, Set<UUID> departments, Set<UUID> teams, boolean canEdit) {

        boolean within(PackRow pack, Audience audience) {
            if (pack.everyone()) {
                return true;
            }
            if (audience == null) {
                return false;
            }
            return audience.users().contains(id)
                || audience.departments().stream().anyMatch(departments::contains)
                || audience.teams().stream().anyMatch(teams::contains);
        }
    }

    private Viewer viewer(UUID userId) {
        var me = users.find(userId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "user_not_found", "User not found"));
        return new Viewer(userId, me.companyId(), me.departments().stream().map(Department::id).collect(java.util.stream.Collectors.toSet()),
            teams.teamIdsOf(userId), canEdit(userId));
    }

    /** 选给的人、部门、团队都要是本公司的（人是在职同事，部门是有人的部门），否则 400 invalid_audience */
    private Audience checkAudience(UUID userId, AudienceView view) {
        if (view == null) {
            return Audience.none();
        }
        var options = audienceOptions(userId);
        var people = new HashSet<>(orEmpty(view.userIds()));
        var departments = new HashSet<>(orEmpty(view.departmentIds()));
        var teamIds = new HashSet<>(orEmpty(view.teamIds()));
        var ok = options.people().stream().map(Person::id).collect(java.util.stream.Collectors.toSet()).containsAll(people)
            && options.departments().stream().map(DepartmentOption::id).collect(java.util.stream.Collectors.toSet())
                .containsAll(departments)
            && options.teams().stream().map(TeamOption::id).collect(java.util.stream.Collectors.toSet()).containsAll(teamIds);
        if (!ok || people.size() + departments.size() + teamIds.size() > 500) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_audience", "Choose people, departments and teams of your company");
        }
        return new Audience(people, departments, teamIds);
    }

    private static <T> List<T> orEmpty(List<T> list) {
        return list == null ? List.of() : list;
    }

    private boolean canEdit(UUID userId) {
        return users.isAdmin(userId) || rows.isEditor(userId);
    }

    /** 我能改的包：自己的收藏，或者（我是编辑时）自己公司的包。看不到的 404，看得到改不了的 403。 */
    private PackRow requireEditable(UUID packId, UUID userId) {
        var pack = rows.findPack(packId).orElseThrow(StickerService::packNotFound);
        if (!pack.company()) {
            if (!pack.ownerId().equals(userId)) {
                throw packNotFound();
            }
            return pack;
        }
        return requireCompanyEditable(pack, userId);
    }

    private PackRow requireCompanyEditable(UUID packId, UUID userId) {
        var pack = rows.findPack(packId).filter(PackRow::company).orElseThrow(StickerService::packNotFound);
        return requireCompanyEditable(pack, userId);
    }

    private PackRow requireCompanyEditable(PackRow pack, UUID userId) {
        if (!pack.companyId().equals(companyOf(userId))) {
            throw packNotFound();
        }
        if (!canEdit(userId)) {
            // 草稿只有编辑知道有：普通人连有没有都不告诉
            if (!pack.published()) {
                throw packNotFound();
            }
            throw notEditor();
        }
        return pack;
    }

    private void requireCanEdit(UUID userId) {
        if (!canEdit(userId)) {
            throw notEditor();
        }
    }

    private void requireAdmin(UUID userId) {
        if (!users.isAdmin(userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "forbidden", "Only company admins can do this");
        }
    }

    private void requireFavoritesRoom(UUID favorites) {
        if (rows.stickerCount(favorites) >= MAX_FAVORITES) {
            throw new ApiException(HttpStatus.CONFLICT, "favorites_full", "You can keep at most 300 stickers");
        }
    }

    private UUID companyOf(UUID userId) {
        return users.find(userId).map(UserSummary::companyId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "user_not_found", "User not found"));
    }

    private CompanyPack companyPack(UUID packId, UUID userId) {
        var pack = rows.findPack(packId).orElseThrow(StickerService::packNotFound);
        return companyPack(pack, rows.hiddenPacks(userId).contains(packId), rows.audiences(List.of(packId)).get(packId), true,
            rows.stickersOf(packId));
    }

    /** withAudience 为 true 时带上选给了谁（只给编辑和管理员看） */
    private static CompanyPack companyPack(PackRow pack, boolean hidden, Audience audience, boolean withAudience,
                                           List<StickerRepository.StickerRow> stickers) {
        var chosen = audience == null ? Audience.none() : audience;
        var view = withAudience
            ? new AudienceView(List.copyOf(chosen.users()), List.copyOf(chosen.departments()), List.copyOf(chosen.teams()))
            : null;
        return new CompanyPack(pack.id(), pack.name(), pack.published(), hidden, pack.everyone(), view,
            stickers.stream().map(Sticker::of).toList());
    }

    private static void requireSameSet(List<UUID> current, List<UUID> wanted) {
        if (wanted.size() != current.size() || !new HashSet<>(current).equals(new LinkedHashSet<>(wanted))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_order", "List every item exactly once");
        }
    }

    /**
     * 收藏的变化推给主人；公司包的变化推给全公司（actor 是改的人，按他找同公司的在职同事）。
     * 草稿的变化也推，大家重新拉一次也看不到草稿
     */
    private void pushPack(PackRow pack, UUID actor) {
        if (pack.company()) {
            pushCompany(actor, pack.id());
        } else {
            push(List.of(pack.ownerId()), pack.id());
        }
    }

    private void pushCompany(UUID actor, UUID packId) {
        var to = new HashSet<>(users.colleagueIds(actor));
        to.add(actor);
        push(to, packId);
    }

    private void push(Collection<UUID> to, UUID packId) {
        if (!to.isEmpty()) {
            pusher.push(to, RealtimeEvent.of("stickers.changed", null, null, new StickersChanged(packId)));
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

    private void deleteQuietly(String key) {
        try {
            storage.delete(key);
        } catch (IOException | RuntimeException e) {
            log.warn("sticker.delete_failed key={}", key);
        }
    }

    /** 存好的图片文件 */
    private record Stored(String key, int width, int height, int bytes) {
    }

    /**
     * 检查、重新编码、存文件（还没进数据库）。超过 5 MB 413 file_too_large；不是 PNG / JPEG / GIF 或解不开 400 invalid_image；
     * 一小时传太多 429。
     */
    private Stored store(UUID userId, MultipartFile file) {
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
        views.queue(key);
        return new Stored(key, image.width(), image.height(), image.bytes().length);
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

    /** 重新编码后的图片：gif 为 true 时是动图，不然是 PNG */
    private record Encoded(byte[] bytes, int width, int height, boolean gif) {
    }

    private static Encoded reencode(byte[] bytes) {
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
                    return new Encoded(gif.bytes(), gif.width(), gif.height(), true);
                }
            }
            var png = Images.stickerPng(new ByteArrayInputStream(bytes), size, SIDE);
            return new Encoded(png.png(), png.width(), png.height(), false);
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

    private static ApiException notEditor() {
        return new ApiException(HttpStatus.FORBIDDEN, "not_sticker_editor", "Only sticker editors can change company stickers");
    }

    private static ApiException packNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "sticker_pack_not_found", "Sticker pack not found");
    }

    private static ApiException stickerNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "sticker_not_found", "Sticker not found");
    }
}
