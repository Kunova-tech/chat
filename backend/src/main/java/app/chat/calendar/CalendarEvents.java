package app.chat.calendar;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;

/**
 * 日历模块对外发的事件（在改库的事务里发出）。日历模块自己听 Changed 通知网页刷新（WebSocket calendar.changed），
 * 通知模块听 ReminderDue 发提醒。事件标题和备注是用户的内容：只放进推送，不写进日志（ADR-0011）。
 */
public final class CalendarEvents {

    private CalendarEvents() {
    }

    /** 事件建了、改了、取消了、有人回复了：这些人（含被改掉的人）要刷新日历。 */
    public record Changed(UUID eventId, Set<UUID> userIds) {
    }

    /**
     * 到点提醒。occurrenceStart 是这一次的开始时间（重复事件是其中的某一次）；minutesBefore 是提前几分钟（0 = 准时）；
     * recipientIds 已经去掉了回复「不参加」的人，免打扰、停用账号由通知模块再筛。
     */
    public record ReminderDue(UUID eventId, String title, Instant occurrenceStart, boolean allDay, int minutesBefore,
                              Set<UUID> recipientIds) {
    }
}
