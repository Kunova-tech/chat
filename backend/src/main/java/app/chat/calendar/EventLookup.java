package app.chat.calendar;

import java.time.Instant;
import java.util.Collection;
import java.util.Map;
import java.util.UUID;

/** 动态模块列表里显示日历事件的标题和时间：按事件 id 现查，只返回这个用户看得到的。 */
public interface EventLookup {

    /**
     * 事件已删除、或者 userId 看不到的（不是组织者、没被邀请、不在事件所属的会话里）不在结果里。
     * startsAt 是事件第一次的开始时间（重复事件不展开）。
     */
    Map<UUID, EventBrief> visibleBriefs(UUID userId, Collection<UUID> eventIds);

    record EventBrief(UUID id, String title, Instant startsAt, boolean allDay) {
    }
}
