package app.chat.calendar.internal;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** 日历接口里的数据，字段见 docs/api/openapi.yaml。 */
final class CalendarDtos {

    private CalendarDtos() {
    }

    /**
     * 新建和修改用同一份。allDay 的事件 start / end 是时区里的 0 点（end 是最后一天的下一天 0 点）。
     * recurrence：none / daily / weekdays / weekly / monthly；reminderMinutes 为空不提醒，0 准时，5 / 15 / 30 / 60 / 1440 提前。
     * 字段的格式在服务里检查，错了回 400 validation_failed 并指出是哪个字段。
     * kind：event（默认）/ task / out_of_office / focus / working_location / birthday，建了不能改（改的时候不看它）。
     * 除了 event，别的种类都没有参加人、会话、线上会议。autoDecline、declineMessage 给外出和专注时间；
     * muteNotifications 给专注时间；locationKind（office / home / other）、locationName 给工作地点。
     */
    record EventRequest(String title, String notes, Instant start, Instant end, Boolean allDay, String timeZone,
                        String recurrence, Integer reminderMinutes, Boolean online, UUID conversationId,
                        List<UUID> attendeeIds, String kind, Boolean autoDecline, String declineMessage,
                        Boolean muteNotifications, String locationKind, String locationName) {
    }

    /** 任务的某一次打勾（done true）或取消（false）。occurrenceStart 是那一次的开始时间（列表里的 start）。 */
    record DoneRequest(Instant occurrenceStart, Boolean done) {
    }

    record ResponseRequest(String response) {
    }

    /** kind 是 channel / group / dm；title 私聊没有；teamId 只有频道有 */
    record ConversationRef(UUID id, String kind, String title, UUID teamId) {
    }

    record PersonRef(UUID id, String displayName) {
    }

    /**
     * comment：这个人开着外出 / 专注时间的自动拒绝时附上的话，别的情况为空。
     * invited：明确邀请的；false 是会话成员（列出来看回复），改事件时不能写回 attendeeIds，不然就变成正式邀请了。
     */
    record AttendeeView(UUID userId, String displayName, String response, String comment, boolean invited) {
    }

    /**
     * 一次出现（列表）或整个系列（按 id 查，start / end 是第一次）。
     * myResponse：organizer / pending / accepted / declined。done：任务的这一次做完了没有（别的种类是 false）。
     */
    record EventView(UUID eventId, Instant start, Instant end, boolean allDay, String title, String notes,
                     String timeZone, String recurrence, Integer reminderMinutes, boolean online,
                     ConversationRef conversation, PersonRef organizer, List<AttendeeView> attendees,
                     String myResponse, boolean canEdit, String kind, boolean done, boolean autoDecline,
                     String declineMessage, boolean muteNotifications, String locationKind, String locationName) {
    }
}
