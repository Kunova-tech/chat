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
     */
    record EventRequest(String title, String notes, Instant start, Instant end, Boolean allDay, String timeZone,
                        String recurrence, Integer reminderMinutes, Boolean online, UUID conversationId,
                        List<UUID> attendeeIds) {
    }

    record ResponseRequest(String response) {
    }

    /** kind 是 channel / group / dm；title 私聊没有；teamId 只有频道有 */
    record ConversationRef(UUID id, String kind, String title, UUID teamId) {
    }

    record PersonRef(UUID id, String displayName) {
    }

    record AttendeeView(UUID userId, String displayName, String response) {
    }

    /**
     * 一次出现（列表）或整个系列（按 id 查，start / end 是第一次）。
     * myResponse：organizer / pending / accepted / declined。
     */
    record EventView(UUID eventId, Instant start, Instant end, boolean allDay, String title, String notes,
                     String timeZone, String recurrence, Integer reminderMinutes, boolean online,
                     ConversationRef conversation, PersonRef organizer, List<AttendeeView> attendees,
                     String myResponse, boolean canEdit) {
    }
}
