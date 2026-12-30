package app.chat.file.internal;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** 分片上传的记录（表 upload_sessions，V54） */
@Repository
class UploadSessionRepository {

    record SessionRow(UUID id, UUID userId, String fileName, long size, long received) {
    }

    private final JdbcClient jdbc;

    UploadSessionRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    private void insert(UUID id, UUID userId, String fileName, long size) {
        jdbc.sql("INSERT INTO upload_sessions (id, user_id, file_name, size) VALUES (:id, :user, :name, :size)")
            .param("id", id).param("user", userId).param("name", fileName).param("size", size)
            .update();
    }

    Optional<SessionRow> find(UUID id) {
        return jdbc.sql("SELECT id, user_id, file_name, size, received FROM upload_sessions WHERE id = :id")
            .param("id", id)
            .query((rs, n) -> new SessionRow(rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class),
                rs.getString("file_name"), rs.getLong("size"), rs.getLong("received")))
            .optional();
    }

    /** 这个人没传完的不到 max 个才记下，返回记下了没有。同一个人的一个一个来：同时开始几个也不会超过 */
    @Transactional
    boolean insertWithin(int max, UUID id, UUID userId, String fileName, long size) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))")
            .param("key", "upload_sessions:" + userId).query((rs, n) -> 1).list();
        if (countOpen(userId) >= max) {
            return false;
        }
        insert(id, userId, fileName, size);
        return true;
    }

    /** 这个人还有几个没传完的 */
    private int countOpen(UUID userId) {
        return jdbc.sql("SELECT count(*) FROM upload_sessions WHERE user_id = :user")
            .param("user", userId).query(Integer.class).single();
    }

    /** 收到的字节数从 from 改成 to；from 不对（别的请求已经改过）返回 false */
    boolean advance(UUID id, long from, long to) {
        return jdbc.sql("""
                UPDATE upload_sessions SET received = :to, updated_at = now()
                WHERE id = :id AND received = :from""")
            .param("id", id).param("from", from).param("to", to)
            .update() == 1;
    }

    /** 删掉记录；已经没有了返回 false */
    boolean delete(UUID id) {
        return jdbc.sql("DELETE FROM upload_sessions WHERE id = :id").param("id", id).update() == 1;
    }

    /** 删掉 cutoff 以后就没动过的，返回它们的 id（好删硬盘上的内容） */
    List<UUID> deleteIdleBefore(Instant cutoff) {
        return jdbc.sql("DELETE FROM upload_sessions WHERE updated_at < :cutoff RETURNING id")
            .param("cutoff", OffsetDateTime.ofInstant(cutoff, ZoneOffset.UTC))
            .query((rs, n) -> rs.getObject("id", UUID.class))
            .list();
    }

    /** 删掉这个人 cutoff 以后就没动过的，返回它们的 id */
    List<UUID> deleteIdleOf(UUID userId, Instant cutoff) {
        return jdbc.sql("DELETE FROM upload_sessions WHERE user_id = :user AND updated_at < :cutoff RETURNING id")
            .param("user", userId)
            .param("cutoff", OffsetDateTime.ofInstant(cutoff, ZoneOffset.UTC))
            .query((rs, n) -> rs.getObject("id", UUID.class))
            .list();
    }

    /** ids 里哪些还有记录 */
    Set<UUID> existing(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return Set.of();
        }
        return jdbc.sql("SELECT id FROM upload_sessions WHERE id IN (:ids)")
            .param("ids", ids)
            .query((rs, n) -> rs.getObject("id", UUID.class))
            .list().stream().collect(Collectors.toSet());
    }
}
