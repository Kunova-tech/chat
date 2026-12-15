package app.chat.conversation.internal;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * 贴纸（V38、V61）：每个人的收藏（owner_id 是他的那一个包）、公司贴纸包（company_id）、
 * 贴纸编辑名单、谁隐藏了哪个公司包。
 */
@Repository
class StickerRepository {

    /** ownerId 和 companyId 正好有一个：有 ownerId 是某人的收藏，有 companyId 是公司包 */
    record PackRow(UUID id, UUID ownerId, UUID companyId, String name, Instant publishedAt, boolean everyone) {

        boolean company() {
            return companyId != null;
        }

        boolean published() {
            return publishedAt != null;
        }
    }

    /** 公司包选给的人、部门、团队（everyone 为 false 时才用） */
    record Audience(Set<UUID> users, Set<UUID> departments, Set<UUID> teams) {

        static Audience none() {
            return new Audience(Set.of(), Set.of(), Set.of());
        }
    }

    record StickerRow(UUID id, UUID packId, String fileKey, String emoji, int width, int height) {
    }

    private static final String PACK_COLUMNS = "id, owner_id, company_id, name, published_at, everyone";

    private final JdbcClient jdbc;

    StickerRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // ---- 包 ----

    Optional<PackRow> findPack(UUID id) {
        return jdbc.sql("SELECT " + PACK_COLUMNS + " FROM sticker_packs WHERE id = :id")
            .param("id", id).query(StickerRepository::pack).optional();
    }

    /** 锁住这个包直到事务结束：加贴纸、排顺序一个一个来，数量和位置不会算错。 */
    void lockPack(UUID id) {
        jdbc.sql("SELECT id FROM sticker_packs WHERE id = :id FOR UPDATE").param("id", id).query(UUID.class).optional();
    }

    Optional<PackRow> findFavorites(UUID userId) {
        return jdbc.sql("SELECT " + PACK_COLUMNS + " FROM sticker_packs WHERE owner_id = :owner")
            .param("owner", userId).query(StickerRepository::pack).optional();
    }

    /** 我的收藏的 id，还没有就建一个（两边同时建也只有一个，靠 sticker_packs_favorites_idx） */
    UUID ensureFavorites(UUID userId) {
        jdbc.sql("""
                INSERT INTO sticker_packs (id, owner_id, name) VALUES (:id, :owner, 'favorites')
                ON CONFLICT (owner_id) WHERE owner_id IS NOT NULL DO NOTHING
                """)
            .param("id", UUID.randomUUID()).param("owner", userId).update();
        return findFavorites(userId).orElseThrow().id();
    }

    /** 公司的贴纸包，按编辑排的顺序；withDrafts 为 false 时只要发布了的 */
    List<PackRow> companyPacks(UUID companyId, boolean withDrafts) {
        return jdbc.sql("SELECT " + PACK_COLUMNS + " FROM sticker_packs WHERE company_id = :company"
                + (withDrafts ? "" : " AND published_at IS NOT NULL") + " ORDER BY position, created_at")
            .param("company", companyId).query(StickerRepository::pack).list();
    }

    int companyPackCount(UUID companyId) {
        return jdbc.sql("SELECT count(*) FROM sticker_packs WHERE company_id = :company")
            .param("company", companyId).query(Integer.class).single();
    }

    /** 新的公司包放在最后面，是草稿 */
    void insertCompanyPack(UUID id, UUID companyId, UUID createdBy, String name) {
        jdbc.sql("""
                INSERT INTO sticker_packs (id, company_id, created_by, name, position)
                VALUES (:id, :company, :by, :name,
                        (SELECT coalesce(max(position), 0) + 1 FROM sticker_packs WHERE company_id = :company))
                """)
            .param("id", id).param("company", companyId).param("by", createdBy).param("name", name).update();
    }

    void renamePack(UUID id, String name) {
        jdbc.sql("UPDATE sticker_packs SET name = :name, updated_at = now() WHERE id = :id")
            .param("id", id).param("name", name).update();
    }

    /** 发布（published 为 true）或改回草稿；已经发布的再发布不改时间 */
    void setPublished(UUID id, boolean published) {
        jdbc.sql(published
                ? "UPDATE sticker_packs SET published_at = coalesce(published_at, now()), updated_at = now() WHERE id = :id"
                : "UPDATE sticker_packs SET published_at = NULL, updated_at = now() WHERE id = :id")
            .param("id", id).update();
    }

    void touchPack(UUID id) {
        jdbc.sql("UPDATE sticker_packs SET updated_at = now() WHERE id = :id").param("id", id).update();
    }

    void deletePack(UUID id) {
        jdbc.sql("DELETE FROM sticker_packs WHERE id = :id").param("id", id).update();
    }

    /** 同一家公司的公司包一个事务一个事务地建、排顺序（事务结束自动放开），数量和顺序不会算错 */
    void lockCompanyPacks(UUID companyId) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))")
            .param("key", "sticker_packs:" + companyId).query((rs, n) -> 1).list();
    }

    List<UUID> companyPackIds(UUID companyId) {
        return jdbc.sql("SELECT id FROM sticker_packs WHERE company_id = :company ORDER BY position, created_at")
            .param("company", companyId).query(UUID.class).list();
    }

    void setCompanyOrder(UUID companyId, List<UUID> ids) {
        for (int i = 0; i < ids.size(); i++) {
            jdbc.sql("UPDATE sticker_packs SET position = :pos WHERE id = :id AND company_id = :company")
                .param("pos", i + 1).param("id", ids.get(i)).param("company", companyId).update();
        }
    }

    // ---- 谁能用 ----

    /** 这些公司包选给的人、部门、团队；没选过的包不在结果里 */
    Map<UUID, Audience> audiences(Collection<UUID> packIds) {
        var users = new HashMap<UUID, Set<UUID>>();
        var departments = new HashMap<UUID, Set<UUID>>();
        var teams = new HashMap<UUID, Set<UUID>>();
        if (!packIds.isEmpty()) {
            jdbc.sql("SELECT pack_id, kind, target_id FROM sticker_pack_audience WHERE pack_id IN (:ids)")
                .param("ids", packIds)
                .query(rs -> {
                    var pack = rs.getObject("pack_id", UUID.class);
                    var into = switch (rs.getString("kind")) {
                        case "user" -> users;
                        case "department" -> departments;
                        default -> teams;
                    };
                    into.computeIfAbsent(pack, k -> new HashSet<>()).add(rs.getObject("target_id", UUID.class));
                });
        }
        var result = new HashMap<UUID, Audience>();
        var all = new HashSet<UUID>(users.keySet());
        all.addAll(departments.keySet());
        all.addAll(teams.keySet());
        for (var pack : all) {
            result.put(pack, new Audience(users.getOrDefault(pack, Set.of()), departments.getOrDefault(pack, Set.of()),
                teams.getOrDefault(pack, Set.of())));
        }
        return result;
    }

    /** 换掉公司包的「谁能用」 */
    void setAudience(UUID packId, boolean everyone, Audience audience) {
        jdbc.sql("UPDATE sticker_packs SET everyone = :everyone, updated_at = now() WHERE id = :id")
            .param("id", packId).param("everyone", everyone).update();
        jdbc.sql("DELETE FROM sticker_pack_audience WHERE pack_id = :id").param("id", packId).update();
        insertTargets(packId, "user", audience.users());
        insertTargets(packId, "department", audience.departments());
        insertTargets(packId, "team", audience.teams());
    }

    private void insertTargets(UUID packId, String kind, Collection<UUID> ids) {
        for (var id : ids) {
            jdbc.sql("INSERT INTO sticker_pack_audience (pack_id, kind, target_id) VALUES (:p, :kind, :id)")
                .param("p", packId).param("kind", kind).param("id", id).update();
        }
    }

    // ---- 隐藏 ----

    Set<UUID> hiddenPacks(UUID userId) {
        return new HashSet<>(jdbc.sql("SELECT pack_id FROM sticker_pack_hidden WHERE user_id = :user")
            .param("user", userId).query(UUID.class).list());
    }

    void setHidden(UUID userId, UUID packId, boolean hidden) {
        jdbc.sql(hidden
                ? "INSERT INTO sticker_pack_hidden (user_id, pack_id) VALUES (:user, :p) ON CONFLICT DO NOTHING"
                : "DELETE FROM sticker_pack_hidden WHERE user_id = :user AND pack_id = :p")
            .param("user", userId).param("p", packId).update();
    }

    // ---- 贴纸编辑 ----

    boolean isEditor(UUID userId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM company_sticker_editors WHERE user_id = :user)")
            .param("user", userId).query(Boolean.class).single();
    }

    List<UUID> editors(UUID companyId) {
        return jdbc.sql("SELECT user_id FROM company_sticker_editors WHERE company_id = :company ORDER BY added_at")
            .param("company", companyId).query(UUID.class).list();
    }

    /** 加成编辑返回 true；本来就是返回 false */
    boolean addEditor(UUID companyId, UUID userId, UUID addedBy) {
        return jdbc.sql("""
                INSERT INTO company_sticker_editors (user_id, company_id, added_by) VALUES (:user, :company, :by)
                ON CONFLICT DO NOTHING
                """)
            .param("user", userId).param("company", companyId).param("by", addedBy).update() == 1;
    }

    boolean removeEditor(UUID companyId, UUID userId) {
        return jdbc.sql("DELETE FROM company_sticker_editors WHERE user_id = :user AND company_id = :company")
            .param("user", userId).param("company", companyId).update() == 1;
    }

    // ---- 贴纸 ----

    /** 每个包的贴纸，按位置排。 */
    Map<UUID, List<StickerRow>> stickers(Collection<UUID> packIds) {
        var result = new HashMap<UUID, List<StickerRow>>();
        if (packIds.isEmpty()) {
            return result;
        }
        jdbc.sql("""
                SELECT id, pack_id, file_key, emoji, width, height FROM stickers
                WHERE pack_id IN (:ids) ORDER BY position, created_at
                """)
            .param("ids", packIds)
            .query(StickerRepository::sticker).list()
            .forEach(s -> result.computeIfAbsent(s.packId(), k -> new ArrayList<>()).add(s));
        return result;
    }

    List<StickerRow> stickersOf(UUID packId) {
        return stickers(List.of(packId)).getOrDefault(packId, List.of());
    }

    Optional<StickerRow> findSticker(UUID id) {
        return jdbc.sql("SELECT id, pack_id, file_key, emoji, width, height FROM stickers WHERE id = :id")
            .param("id", id).query(StickerRepository::sticker).optional();
    }

    /** 这个包里用同一张图片的贴纸（收藏过的不再收藏一次） */
    Optional<StickerRow> findInPackByFile(UUID packId, String fileKey) {
        return jdbc.sql("""
                SELECT id, pack_id, file_key, emoji, width, height FROM stickers
                WHERE pack_id = :p AND file_key = :key ORDER BY created_at LIMIT 1
                """)
            .param("p", packId).param("key", fileKey).query(StickerRepository::sticker).optional();
    }

    int stickerCount(UUID packId) {
        return jdbc.sql("SELECT count(*) FROM stickers WHERE pack_id = :p").param("p", packId)
            .query(Integer.class).single();
    }

    /** 加一张贴纸：first 为 true 放在最前面（收藏新加的在前），不然放在最后面（公司包按编辑传的顺序） */
    void insertSticker(UUID id, UUID packId, String fileKey, String emoji, int width, int height, boolean first) {
        var position = first
            ? "(SELECT coalesce(min(position), 1) - 1 FROM stickers WHERE pack_id = :pack)"
            : "(SELECT coalesce(max(position), 0) + 1 FROM stickers WHERE pack_id = :pack)";
        jdbc.sql("INSERT INTO stickers (id, pack_id, file_key, emoji, width, height, position) "
                + "VALUES (:id, :pack, :key, :emoji, :w, :h, " + position + ")")
            .param("id", id).param("pack", packId).param("key", fileKey).param("emoji", emoji)
            .param("w", width).param("h", height).update();
    }

    /** 删掉包里的这些贴纸，返回删了几张 */
    int deleteStickers(UUID packId, Collection<UUID> ids) {
        return jdbc.sql("DELETE FROM stickers WHERE pack_id = :p AND id IN (:ids)")
            .param("p", packId).param("ids", ids).update();
    }

    List<UUID> stickerIds(UUID packId) {
        return jdbc.sql("SELECT id FROM stickers WHERE pack_id = :p ORDER BY position, created_at")
            .param("p", packId).query(UUID.class).list();
    }

    /** ids 是包里全部贴纸的新顺序。 */
    void setStickerOrder(UUID packId, List<UUID> ids) {
        for (int i = 0; i < ids.size(); i++) {
            jdbc.sql("UPDATE stickers SET position = :pos WHERE id = :id AND pack_id = :p")
                .param("pos", i + 1).param("id", ids.get(i)).param("p", packId).update();
        }
    }

    private static PackRow pack(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        var published = rs.getObject("published_at", OffsetDateTime.class);
        return new PackRow(rs.getObject("id", UUID.class), rs.getObject("owner_id", UUID.class),
            rs.getObject("company_id", UUID.class), rs.getString("name"), published == null ? null : published.toInstant(),
            rs.getBoolean("everyone"));
    }

    private static StickerRow sticker(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new StickerRow(rs.getObject("id", UUID.class), rs.getObject("pack_id", UUID.class),
            rs.getString("file_key"), rs.getString("emoji"), rs.getInt("width"), rs.getInt("height"));
    }
}
