package app.chat.conversation.internal;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 贴纸包、贴纸、每个人面板里的包（V38）。 */
@Repository
class StickerRepository {

    record PackRow(UUID id, UUID ownerId, String name, Instant createdAt) {
    }

    record StickerRow(UUID id, UUID packId, String fileKey, String emoji, int width, int height) {
    }

    private final JdbcClient jdbc;

    StickerRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // ---- 包 ----

    void insertPack(UUID id, UUID ownerId, String name) {
        jdbc.sql("INSERT INTO sticker_packs (id, owner_id, name) VALUES (:id, :owner, :name)")
            .param("id", id).param("owner", ownerId).param("name", name).update();
    }

    Optional<PackRow> findPack(UUID id) {
        return jdbc.sql("SELECT id, owner_id, name, created_at FROM sticker_packs WHERE id = :id")
            .param("id", id).query(StickerRepository::pack).optional();
    }

    /** 锁住这个包直到事务结束：加贴纸、排顺序一个一个来，数量和位置不会算错。没有这个包返回 empty。 */
    Optional<PackRow> lockPack(UUID id) {
        return jdbc.sql("SELECT id, owner_id, name, created_at FROM sticker_packs WHERE id = :id FOR UPDATE")
            .param("id", id).query(StickerRepository::pack).optional();
    }

    int ownedPackCount(UUID ownerId) {
        return jdbc.sql("SELECT count(*) FROM sticker_packs WHERE owner_id = :owner")
            .param("owner", ownerId).query(Integer.class).single();
    }

    void renamePack(UUID id, String name) {
        jdbc.sql("UPDATE sticker_packs SET name = :name, updated_at = now() WHERE id = :id")
            .param("id", id).param("name", name).update();
    }

    void touchPack(UUID id) {
        jdbc.sql("UPDATE sticker_packs SET updated_at = now() WHERE id = :id").param("id", id).update();
    }

    void deletePack(UUID id) {
        jdbc.sql("DELETE FROM sticker_packs WHERE id = :id").param("id", id).update();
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

    Optional<StickerRow> findSticker(UUID id) {
        return jdbc.sql("SELECT id, pack_id, file_key, emoji, width, height FROM stickers WHERE id = :id")
            .param("id", id).query(StickerRepository::sticker).optional();
    }

    /** 我自己的包里用同一张图片的贴纸（收藏过的不再收藏一次） */
    Optional<StickerRow> findOwnedByFile(UUID ownerId, String fileKey) {
        return jdbc.sql("""
                SELECT s.id, s.pack_id, s.file_key, s.emoji, s.width, s.height
                FROM stickers s JOIN sticker_packs p ON p.id = s.pack_id
                WHERE p.owner_id = :owner AND s.file_key = :key
                ORDER BY s.created_at LIMIT 1
                """)
            .param("owner", ownerId).param("key", fileKey).query(StickerRepository::sticker).optional();
    }

    int stickerCount(UUID packId) {
        return jdbc.sql("SELECT count(*) FROM stickers WHERE pack_id = :p").param("p", packId)
            .query(Integer.class).single();
    }

    /** 加在包的最后面。 */
    void insertSticker(UUID id, UUID packId, String fileKey, String emoji, int width, int height) {
        jdbc.sql("""
                INSERT INTO stickers (id, pack_id, file_key, emoji, width, height, position)
                VALUES (:id, :pack, :key, :emoji, :w, :h,
                        (SELECT coalesce(max(position), 0) + 1 FROM stickers WHERE pack_id = :pack))
                """)
            .param("id", id).param("pack", packId).param("key", fileKey).param("emoji", emoji)
            .param("w", width).param("h", height).update();
    }

    void setEmoji(UUID id, String emoji) {
        jdbc.sql("UPDATE stickers SET emoji = :emoji WHERE id = :id").param("id", id).param("emoji", emoji).update();
    }

    void deleteSticker(UUID id) {
        jdbc.sql("DELETE FROM stickers WHERE id = :id").param("id", id).update();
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

    // ---- 每个人的面板 ----

    /** 我面板里的包，按我排的顺序。 */
    List<PackRow> myPacks(UUID userId) {
        return jdbc.sql("""
                SELECT p.id, p.owner_id, p.name, p.created_at
                FROM user_sticker_packs u JOIN sticker_packs p ON p.id = u.pack_id
                WHERE u.user_id = :user ORDER BY u.position, u.added_at
                """)
            .param("user", userId).query(StickerRepository::pack).list();
    }

    int myPackCount(UUID userId) {
        return jdbc.sql("SELECT count(*) FROM user_sticker_packs WHERE user_id = :user")
            .param("user", userId).query(Integer.class).single();
    }

    boolean isAdded(UUID userId, UUID packId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM user_sticker_packs WHERE user_id = :user AND pack_id = :p)")
            .param("user", userId).param("p", packId).query(Boolean.class).single();
    }

    /** 加到面板最后面；已经有了返回 false。 */
    boolean addToUser(UUID userId, UUID packId) {
        return jdbc.sql("""
                INSERT INTO user_sticker_packs (user_id, pack_id, position)
                VALUES (:user, :p, (SELECT coalesce(max(position), 0) + 1 FROM user_sticker_packs WHERE user_id = :user))
                ON CONFLICT DO NOTHING
                """)
            .param("user", userId).param("p", packId).update() == 1;
    }

    List<UUID> myPackIds(UUID userId) {
        return jdbc.sql("SELECT pack_id FROM user_sticker_packs WHERE user_id = :user ORDER BY position, added_at")
            .param("user", userId).query(UUID.class).list();
    }

    void setMyOrder(UUID userId, List<UUID> ids) {
        for (int i = 0; i < ids.size(); i++) {
            jdbc.sql("UPDATE user_sticker_packs SET position = :pos WHERE user_id = :user AND pack_id = :p")
                .param("pos", i + 1).param("user", userId).param("p", ids.get(i)).update();
        }
    }

    /** 面板里有这个包的人（包括主人）。 */
    List<UUID> holders(UUID packId) {
        return jdbc.sql("SELECT user_id FROM user_sticker_packs WHERE pack_id = :p")
            .param("p", packId).query(UUID.class).list();
    }

    private static PackRow pack(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new PackRow(rs.getObject("id", UUID.class), rs.getObject("owner_id", UUID.class), rs.getString("name"),
            rs.getObject("created_at", OffsetDateTime.class).toInstant());
    }

    private static StickerRow sticker(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new StickerRow(rs.getObject("id", UUID.class), rs.getObject("pack_id", UUID.class),
            rs.getString("file_key"), rs.getString("emoji"), rs.getInt("width"), rs.getInt("height"));
    }
}
