package app.chat.call.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** calls 和 call_participants 两张表（V22、V23）。 */
@Repository
class CallRepository {

    record CallRow(UUID id, UUID conversationId, String kind, UUID startedBy, Instant startedAt, Instant answeredAt,
                   Instant endedAt, String endReason, Instant roomJoinedAt) {

        boolean ended() {
            return endedAt != null;
        }

        boolean meeting() {
            return "meeting".equals(kind);
        }
    }

    /** sid：现在（或最后离开的）LiveKit 连接；replacedSid：换设备时被顶掉的旧连接（V24）；
     * droppedAt：断了线、正在等他回来（V76，这时 state 还是 joined）。 */
    record ParticipantRow(UUID userId, String state, Instant joinedAt, Instant leftAt, int totalSeconds, String sid,
                          String replacedSid, Instant droppedAt) {

        boolean waitedFor() {
            return "joined".equals(state) && droppedAt != null;
        }
    }

    private static final String SELECT_CALL = """
        SELECT id, conversation_id, kind, started_by, started_at, answered_at, ended_at, end_reason, room_joined_at
        FROM calls
        """;

    private final JdbcClient jdbc;

    CallRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 新建通话。会话里已经有进行中的通话时什么都不做，返回 false（唯一索引挡住，不报错）。 */
    boolean insert(UUID id, UUID conversationId, String kind, UUID startedBy, Instant at) {
        return jdbc.sql("""
                INSERT INTO calls (id, conversation_id, kind, started_by, started_at)
                VALUES (:id, :c, :kind, :by, :at)
                ON CONFLICT (conversation_id) WHERE ended_at IS NULL DO NOTHING
                """)
            .param("id", id).param("c", conversationId).param("kind", kind).param("by", startedBy)
            .param("at", ts(at)).update() == 1;
    }

    Optional<CallRow> find(UUID callId) {
        return jdbc.sql(SELECT_CALL + " WHERE id = :id").param("id", callId).query(CallRepository::map).optional();
    }

    /** 读出并锁住这次通话（同一个通话的改动排队做，不会两个请求同时把它结束）。 */
    Optional<CallRow> lock(UUID callId) {
        return jdbc.sql(SELECT_CALL + " WHERE id = :id FOR UPDATE").param("id", callId)
            .query(CallRepository::map).optional();
    }

    /** 正在打给这个人的通话（还在响、没结束、在 since 之后开始的），新的在前。 */
    List<CallRow> ringingFor(UUID userId, Instant since) {
        return jdbc.sql(SELECT_CALL + """
                WHERE ended_at IS NULL AND started_at > :since
                  AND id IN (SELECT call_id FROM call_participants WHERE user_id = :user AND state = 'ringing')
                ORDER BY started_at DESC
                """)
            .param("user", userId).param("since", ts(since)).query(CallRepository::map).list();
    }

    Optional<UUID> activeId(UUID conversationId) {
        return jdbc.sql("SELECT id FROM calls WHERE conversation_id = :c AND ended_at IS NULL")
            .param("c", conversationId).query(UUID.class).optional();
    }

    List<ParticipantRow> participants(UUID callId) {
        return jdbc.sql("""
                SELECT user_id, state, joined_at, left_at, total_seconds, livekit_sid, replaced_sid, dropped_at
                FROM call_participants
                WHERE call_id = :id ORDER BY joined_at NULLS LAST, user_id
                """)
            .param("id", callId)
            .query((rs, n) -> new ParticipantRow(rs.getObject("user_id", UUID.class), rs.getString("state"),
                instant(rs, "joined_at"), instant(rs, "left_at"), rs.getInt("total_seconds"),
                rs.getString("livekit_sid"), rs.getString("replaced_sid"), instant(rs, "dropped_at")))
            .list();
    }

    void addRinging(UUID callId, UUID userId) {
        jdbc.sql("INSERT INTO call_participants (call_id, user_id, state) VALUES (:id, :user, 'ringing')")
            .param("id", callId).param("user", userId).update();
    }

    /**
     * 进入通话（没有这一行就新建；拒绝过、离开过的也可以再进）。sid 是 LiveKit 连接的 sid，
     * 从接口加入时还不知道（null），webhook 来了再记上。重新进来是新的一段，旧的 sid 都清掉。
     */
    void markJoined(UUID callId, UUID userId, Instant at, String sid) {
        jdbc.sql("""
                INSERT INTO call_participants (call_id, user_id, state, joined_at, livekit_sid)
                VALUES (:id, :user, 'joined', :at, :sid)
                ON CONFLICT (call_id, user_id) DO UPDATE
                SET state = 'joined', joined_at = :at, livekit_sid = :sid, replaced_sid = NULL, dropped_at = NULL
                """)
            .param("id", callId).param("user", userId).param("at", ts(at)).param("sid", sid).update();
    }

    /** 已经在里面的人连上了一个新连接（换设备、重连）：记下现在的 sid，不用再等他了。 */
    void setSid(UUID callId, UUID userId, String sid) {
        jdbc.sql("""
                UPDATE call_participants SET livekit_sid = coalesce(:sid, livekit_sid), dropped_at = NULL
                WHERE call_id = :id AND user_id = :user
                """)
            .param("id", callId).param("user", userId).param("sid", sid).update();
    }

    /** 断线了，先等他回来：还算在里面，记下从什么时候开始等。sid 是断开的那个连接，它迟到的 joined 不算回来。 */
    void markDropped(UUID callId, UUID userId, Instant at, String sid) {
        jdbc.sql("""
                UPDATE call_participants SET dropped_at = :at, livekit_sid = coalesce(:sid, livekit_sid)
                WHERE call_id = :id AND user_id = :user AND state = 'joined'
                """)
            .param("id", callId).param("user", userId).param("at", ts(at)).param("sid", sid).update();
    }

    /** 有人断线、从 cutoff 之前就开始等、还没结束的通话。 */
    List<UUID> droppedBefore(Instant cutoff) {
        return jdbc.sql("""
                SELECT DISTINCT c.id FROM calls c JOIN call_participants p ON p.call_id = c.id
                WHERE c.ended_at IS NULL AND p.state = 'joined' AND p.dropped_at <= :cutoff
                """)
            .param("cutoff", ts(cutoff)).query(UUID.class).list();
    }

    /** 已经在里面的人又从接口加入（比如换了设备）：现在的连接马上会被新连接顶掉，它的 left 不算离开。 */
    void markReplacing(UUID callId, UUID userId) {
        jdbc.sql("""
                UPDATE call_participants SET replaced_sid = livekit_sid
                WHERE call_id = :id AND user_id = :user AND livekit_sid IS NOT NULL
                """)
            .param("id", callId).param("user", userId).update();
    }

    /**
     * 离开：只对还在里面的人有效，把这一段的时长加到 total_seconds。sid 是离开的那个连接（从接口离开时为 null，
     * 保留原来的），记下来以后，同一个连接迟到的 joined 认得出是旧消息。
     */
    boolean markLeft(UUID callId, UUID userId, Instant at, String sid) {
        return jdbc.sql("""
                UPDATE call_participants
                SET state = 'left', left_at = :at, dropped_at = NULL, livekit_sid = coalesce(:sid, livekit_sid),
                    total_seconds = total_seconds + greatest(0, floor(extract(epoch FROM (CAST(:at AS timestamptz) - joined_at))))::int
                WHERE call_id = :id AND user_id = :user AND state = 'joined'
                """)
            .param("id", callId).param("user", userId).param("at", ts(at)).param("sid", sid).update() == 1;
    }

    /** ringing → declined / missed。只改还在响的人，返回改没改。 */
    boolean stopRinging(UUID callId, UUID userId, String newState) {
        return jdbc.sql("""
                UPDATE call_participants SET state = :state
                WHERE call_id = :id AND user_id = :user AND state = 'ringing'
                """)
            .param("id", callId).param("user", userId).param("state", newState).update() == 1;
    }

    void setAnswered(UUID callId, Instant at) {
        jdbc.sql("UPDATE calls SET answered_at = :at WHERE id = :id AND answered_at IS NULL")
            .param("id", callId).param("at", ts(at)).update();
    }

    void setRoomJoined(UUID callId, Instant at) {
        jdbc.sql("UPDATE calls SET room_joined_at = :at WHERE id = :id AND room_joined_at IS NULL")
            .param("id", callId).param("at", ts(at)).update();
    }

    /** 结束通话。只有第一个结束它的请求返回 true，通话记录只由它写。 */
    boolean end(UUID callId, Instant at, String reason) {
        return jdbc.sql("UPDATE calls SET ended_at = :at, end_reason = :reason WHERE id = :id AND ended_at IS NULL")
            .param("id", callId).param("at", ts(at)).param("reason", reason).update() == 1;
    }

    /** 还有人在响、且开始时间早于 cutoff 的进行中通话（响铃从发起时开始）。 */
    List<UUID> ringingSince(Instant cutoff) {
        return jdbc.sql("""
                SELECT DISTINCT c.id FROM calls c JOIN call_participants p ON p.call_id = c.id
                WHERE c.ended_at IS NULL AND p.state = 'ringing' AND c.started_at <= :cutoff
                """)
            .param("cutoff", ts(cutoff)).query(UUID.class).list();
    }

    /** 开始时间早于 cutoff、却从来没有人真正进过房间的进行中通话。 */
    List<UUID> nobodyJoinedSince(Instant cutoff) {
        return jdbc.sql("""
                SELECT id FROM calls WHERE ended_at IS NULL AND room_joined_at IS NULL AND started_at <= :cutoff
                """)
            .param("cutoff", ts(cutoff)).query(UUID.class).list();
    }

    /** 有人真正进过房间（第一次在 cutoff 之前）、还没结束的通话。 */
    List<UUID> roomJoinedBefore(Instant cutoff) {
        return jdbc.sql("""
                SELECT id FROM calls WHERE ended_at IS NULL AND room_joined_at IS NOT NULL AND room_joined_at <= :cutoff
                """)
            .param("cutoff", ts(cutoff)).query(UUID.class).list();
    }

    private static OffsetDateTime ts(Instant at) {
        return OffsetDateTime.ofInstant(at, ZoneOffset.UTC);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static CallRow map(ResultSet rs, int rowNum) throws SQLException {
        return new CallRow(rs.getObject("id", UUID.class), rs.getObject("conversation_id", UUID.class),
            rs.getString("kind"), rs.getObject("started_by", UUID.class), instant(rs, "started_at"),
            instant(rs, "answered_at"), instant(rs, "ended_at"), rs.getString("end_reason"),
            instant(rs, "room_joined_at"));
    }
}
