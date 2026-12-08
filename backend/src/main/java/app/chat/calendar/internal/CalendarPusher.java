package app.chat.calendar.internal;

import app.chat.calendar.CalendarEvents.Changed;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import java.util.UUID;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * 日历事件建了、改了、取消了、有人回复了：告诉相关的人刷新日历。
 * 放在日历模块里直接推：会话模块依赖实时推送模块，实时推送模块再依赖日历会成环。
 * 只带事件 id，内容让客户端重新拉；事务提交后才推。
 */
@Component
class CalendarPusher {

    /** calendar.changed 的 data */
    record CalendarChanged(UUID eventId) {
    }

    private final EventPusher pusher;

    CalendarPusher(EventPusher pusher) {
        this.pusher = pusher;
    }

    @EventListener
    void on(Changed event) {
        pusher.push(event.userIds(), RealtimeEvent.of("calendar.changed", null, null, new CalendarChanged(event.eventId())));
    }
}
