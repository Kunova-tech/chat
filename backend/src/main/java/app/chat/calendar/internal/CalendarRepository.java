package app.chat.calendar.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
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

/** calendar_events、calendar_attendees（V29）和任务打勾 calendar_task_done（V44）。 */
@Repository
class CalendarRepository {

    /**
     * kind：event / task / out_of_office / focus / working_location / birthday（V44）。
     * autoDecline、declineMessage 只对外出、专注时间有意义；muteNotifications 只对专注时间；locationKind、locationName 只对工作地点。
     */
    record EventRow(UUID id, UUID organizerId, String title, String notes, Instant startsAt, Instant endsAt,
                    boolean allDay, String timeZone, String recurrence, Integer reminderMinutes, boolean online,
                    UUID conversationId, Instant nextReminderAt, String kind, boolean autoDecline,
                    String declineMessage, boolean muteNotifications, String locationKind, String locationName) {

        Series series() {
            return new Series(startsAt, endsAt, allDay, java.time.ZoneId.of(timeZone), recurrence);
        }

        boolean isEvent() {
            return "event".equals(kind);
        }
    }

    /** invited：组织者明确邀请的；false 是会话成员自己回复时插入的。comment：自动拒绝时附上的话。 */
    record AttendeeRow(UUID userId, String response, boolean invited, String comment) {
    }

    private static final String COLUMNS = """
        e.id, e.organizer_id, e.title, e.notes, e.starts_at, e.ends_at, e.all_day, e.time_zone, e.recurrence,
        e.reminder_minutes, e.online, e.conversation_id, e.next_reminder_at, e.kind, e.auto_decline,
        e.decline_message, e.mute_notifications, e.location_kind, e.location_name
        """;

    private final JdbcClient jdbc;

    CalendarRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Optional<EventRow> find(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM calendar_events e WHERE e.id = :id").param("id", id)
            .query(CalendarRepository::map).optional();
    }

    /** 按 id 批量查，不存在的不在结果里。 */
    List<EventRow> findAll(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("SELECT " + COLUMNS + " FROM calendar_events e WHERE e.id IN (:ids)").param("ids", ids)
            .query(CalendarRepository::map).list();
    }

    void insert(EventRow e) {
        jdbc.sql("""
                INSERT INTO calendar_events (id, organizer_id, title, notes, starts_at, ends_at, all_day, time_zone,
                    recurrence, reminder_minutes, online, conversation_id, next_reminder_at, kind, auto_decline,
                    decline_message, mute_notifications, location_kind, location_name)
                VALUES (:id, :organizer, :title, :notes, :starts, :ends, :allDay, :zone, :recurrence, :reminder,
                    :online, :conversation, :next, :kind, :autoDecline, :declineMessage, :mute, :locationKind,
                    :locationName)
                """)
            .param("id", e.id()).param("organizer", e.organizerId()).param("title", e.title())
            .param("notes", e.notes()).param("starts", ts(e.startsAt())).param("ends", ts(e.endsAt()))
            .param("allDay", e.allDay()).param("zone", e.timeZone()).param("recurrence", e.recurrence())
            .param("reminder", e.reminderMinutes(), Types.INTEGER).param("online", e.online())
            .param("conversation", e.conversationId(), Types.OTHER)
            .param("next", e.nextReminderAt() == null ? null : ts(e.nextReminderAt()), Types.TIMESTAMP_WITH_TIMEZONE)
            .param("kind", e.kind()).param("autoDecline", e.autoDecline()).param("declineMessage", e.declineMessage())
            .param("mute", e.muteNotifications()).param("locationKind", e.locationKind(), Types.VARCHAR)
            .param("locationName", e.locationName())
            .update();
    }

    /** 改事件。种类建了就不能改（kind 不在这里）。 */
    void update(EventRow e) {
        jdbc.sql("""
                UPDATE calendar_events SET title = :title, notes = :notes, starts_at = :starts, ends_at = :ends,
                    all_day = :allDay, time_zone = :zone, recurrence = :recurrence, reminder_minutes = :reminder,
                    online = :online, conversation_id = :conversation, next_reminder_at = :next,
                    auto_decline = :autoDecline, decline_message = :declineMessage, mute_notifications = :mute,
                    location_kind = :locationKind, location_name = :locationName, updated_at = now()
                WHERE id = :id
                """)
            .param("id", e.id()).param("title", e.title())
            .param("notes", e.notes()).param("starts", ts(e.startsAt())).param("ends", ts(e.endsAt()))
            .param("allDay", e.allDay()).param("zone", e.timeZone()).param("recurrence", e.recurrence())
            .param("reminder", e.reminderMinutes(), Types.INTEGER).param("online", e.online())
            .param("conversation", e.conversationId(), Types.OTHER)
            .param("next", e.nextReminderAt() == null ? null : ts(e.nextReminderAt()), Types.TIMESTAMP_WITH_TIMEZONE)
            .param("autoDecline", e.autoDecline()).param("declineMessage", e.declineMessage())
            .param("mute", e.muteNotifications()).param("locationKind", e.locationKind(), Types.VARCHAR)
            .param("locationName", e.locationName())
            .update();
    }

    void delete(UUID id) {
        jdbc.sql("DELETE FROM calendar_events WHERE id = :id").param("id", id).update();
    }

    /**
     * 我看得到、和 [from, to) 可能有关的事件：我组织的、明确邀请我的、发给我所在会话的。
     * 重复的事件只要开始得比 to 早就算（具体哪几次由调用方展开）。
     */
    List<EventRow> visibleBetween(UUID me, Collection<UUID> myConversations, Instant from, Instant to) {
        var viaConversation = myConversations.isEmpty() ? "" : " OR e.conversation_id IN (:convs)";
        var spec = jdbc.sql("SELECT " + COLUMNS + """
                 FROM calendar_events e
                WHERE (e.organizer_id = :me
                       OR EXISTS (SELECT 1 FROM calendar_attendees a
                                  WHERE a.event_id = e.id AND a.user_id = :me AND a.invited)
                """ + viaConversation + """
                      )
                  AND e.starts_at < :to
                  AND (e.recurrence <> 'none' OR e.ends_at > :from)
                ORDER BY e.starts_at
                """)
            .param("me", me).param("from", ts(from)).param("to", ts(to));
        if (!myConversations.isEmpty()) {
            spec = spec.param("convs", myConversations);
        }
        return spec.query(CalendarRepository::map).list();
    }

    /** 这些人自己的外出、专注时间、工作地点（和 [from, to) 可能有关的；重复的由调用方展开）。 */
    List<EventRow> statusesBetween(Collection<UUID> userIds, Instant from, Instant to) {
        if (userIds.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM calendar_events e
                WHERE e.organizer_id IN (:users)
                  AND e.kind IN ('out_of_office', 'focus', 'working_location')
                  AND e.starts_at < :to
                  AND (e.recurrence <> 'none' OR e.ends_at > :from)
                ORDER BY e.starts_at
                """)
            .param("users", userIds).param("from", ts(from)).param("to", ts(to))
            .query(CalendarRepository::map).list();
    }

    /** 我是不是被明确邀请的。 */
    boolean invited(UUID eventId, UUID userId) {
        return jdbc.sql("SELECT 1 FROM calendar_attendees WHERE event_id = :e AND user_id = :u AND invited")
            .param("e", eventId).param("u", userId).query(Integer.class).optional().isPresent();
    }

    Map<UUID, List<AttendeeRow>> attendees(Collection<UUID> eventIds) {
        var result = new HashMap<UUID, List<AttendeeRow>>();
        if (eventIds.isEmpty()) {
            return result;
        }
        jdbc.sql("SELECT event_id, user_id, response, invited, comment FROM calendar_attendees WHERE event_id IN (:ids)")
            .param("ids", eventIds)
            .query(rs -> {
                result.computeIfAbsent(rs.getObject("event_id", UUID.class), k -> new java.util.ArrayList<>())
                    .add(new AttendeeRow(rs.getObject("user_id", UUID.class), rs.getString("response"),
                        rs.getBoolean("invited"), rs.getString("comment")));
            });
        return result;
    }

    List<AttendeeRow> attendees(UUID eventId) {
        return attendees(List.of(eventId)).getOrDefault(eventId, List.of());
    }

    /** 把明确邀请的名单改成 userIds：新的加进去（已经有回复的保留回复，并算作被邀请），不在名单里的邀请删掉。 */
    void setInvited(UUID eventId, Collection<UUID> userIds) {
        jdbc.sql("DELETE FROM calendar_attendees WHERE event_id = :e AND invited AND user_id NOT IN (:keep)")
            .param("e", eventId).param("keep", userIds.isEmpty() ? List.of(new UUID(0, 0)) : userIds).update();
        for (var userId : userIds) {
            jdbc.sql("""
                    INSERT INTO calendar_attendees (event_id, user_id, response, invited)
                    VALUES (:e, :u, 'pending', true)
                    ON CONFLICT (event_id, user_id) DO UPDATE SET invited = true
                    """)
                .param("e", eventId).param("u", userId).update();
        }
    }

    /** 时间改了：所有人的回复回到「待回复」。 */
    void resetResponses(UUID eventId) {
        jdbc.sql("UPDATE calendar_attendees SET response = 'pending', comment = NULL WHERE event_id = :e")
            .param("e", eventId).update();
    }

    /** 换了会话：以前会话成员自己回复留下的行删掉。 */
    void deleteMemberResponses(UUID eventId) {
        jdbc.sql("DELETE FROM calendar_attendees WHERE event_id = :e AND NOT invited").param("e", eventId).update();
    }

    /** 自己回复：自动拒绝留下的话清掉。 */
    void respond(UUID eventId, UUID userId, String response) {
        respond(eventId, userId, response, null);
    }

    /** 回复，带上一句话（自动拒绝时是「外出中」那句）。 */
    void respond(UUID eventId, UUID userId, String response, String comment) {
        jdbc.sql("""
                INSERT INTO calendar_attendees (event_id, user_id, response, invited, comment)
                VALUES (:e, :u, :r, false, :c)
                ON CONFLICT (event_id, user_id) DO UPDATE SET response = EXCLUDED.response, comment = EXCLUDED.comment
                """)
            .param("e", eventId).param("u", userId).param("r", response).param("c", comment, Types.VARCHAR).update();
    }

    /**
     * 明确邀请了我、我还没拒绝、和 [from, to) 有重叠的不重复的会（外出、专注时间开了自动拒绝时，已有的会也拒掉）。
     * 重复的会不拒：回复只能针对整个系列，拒了会把以后每一次都拒掉。
     */
    List<EventRow> invitationsOverlapping(UUID userId, Instant from, Instant to) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM calendar_events e
                 JOIN calendar_attendees a ON a.event_id = e.id AND a.user_id = :me AND a.invited
                WHERE e.kind = 'event' AND e.recurrence = 'none' AND e.organizer_id <> :me
                  AND a.response <> 'declined'
                  AND e.starts_at < :to AND e.ends_at > :from
                """)
            .param("me", userId).param("from", ts(from)).param("to", ts(to))
            .query(CalendarRepository::map).list();
    }

    /** 任务的这一次打勾或取消打勾。 */
    void setDone(UUID eventId, Instant occurrenceStart, boolean done) {
        if (done) {
            jdbc.sql("""
                    INSERT INTO calendar_task_done (event_id, occurrence_start) VALUES (:e, :at)
                    ON CONFLICT DO NOTHING
                    """)
                .param("e", eventId).param("at", ts(occurrenceStart)).update();
        } else {
            jdbc.sql("DELETE FROM calendar_task_done WHERE event_id = :e AND occurrence_start = :at")
                .param("e", eventId).param("at", ts(occurrenceStart)).update();
        }
    }

    /** 这些任务做完了的那几次（开始时间）。 */
    Map<UUID, Set<Instant>> doneOccurrences(Collection<UUID> eventIds) {
        var result = new HashMap<UUID, Set<Instant>>();
        if (eventIds.isEmpty()) {
            return result;
        }
        jdbc.sql("SELECT event_id, occurrence_start FROM calendar_task_done WHERE event_id IN (:ids)")
            .param("ids", eventIds)
            .query(rs -> {
                result.computeIfAbsent(rs.getObject("event_id", UUID.class), k -> new HashSet<>())
                    .add(instant(rs, "occurrence_start"));
            });
        return result;
    }

    /** 到点要提醒的事件，加行锁、跳过别的实例正在处理的（两个实例同时跑也不会发两遍）。 */
    List<EventRow> lockDue(Instant now, int limit) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM calendar_events e
                WHERE e.next_reminder_at IS NOT NULL AND e.next_reminder_at <= :now
                ORDER BY e.next_reminder_at
                LIMIT :limit
                FOR UPDATE SKIP LOCKED
                """)
            .param("now", ts(now)).param("limit", limit).query(CalendarRepository::map).list();
    }

    void setNextReminder(UUID eventId, Instant next) {
        jdbc.sql("UPDATE calendar_events SET next_reminder_at = :next WHERE id = :id")
            .param("id", eventId)
            .param("next", next == null ? null : ts(next), Types.TIMESTAMP_WITH_TIMEZONE).update();
    }

    private static OffsetDateTime ts(Instant at) {
        return OffsetDateTime.ofInstant(at, ZoneOffset.UTC);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static EventRow map(ResultSet rs, int row) throws SQLException {
        int reminderValue = rs.getInt("reminder_minutes");
        Integer reminder = rs.wasNull() ? null : reminderValue;
        return new EventRow(rs.getObject("id", UUID.class), rs.getObject("organizer_id", UUID.class),
            rs.getString("title"), rs.getString("notes"), instant(rs, "starts_at"), instant(rs, "ends_at"),
            rs.getBoolean("all_day"), rs.getString("time_zone"), rs.getString("recurrence"),
            reminder, rs.getBoolean("online"), rs.getObject("conversation_id", UUID.class),
            instant(rs, "next_reminder_at"), rs.getString("kind"), rs.getBoolean("auto_decline"),
            rs.getString("decline_message"), rs.getBoolean("mute_notifications"), rs.getString("location_kind"),
            rs.getString("location_name"));
    }
}
