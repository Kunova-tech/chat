package app.chat.calendar;

import java.time.DayOfWeek;
import java.time.Instant;
import java.util.Collection;
import java.util.Map;
import java.util.Set;

/** 通知模块问日历：谁正在专注时间里、并且选了「不推送通知」；每个人哪几天上班。 */
public interface CalendarStatus {

    /** userIds 里此刻（at）在专注时间、开了不推送的那些人。 */
    Set<java.util.UUID> mutedAt(Collection<java.util.UUID> userIds, Instant at);

    /** 每个人「工作时间」里设的上班日。没设过的人是周一到周五；每个 userId 都有，一天都不上班的是空集合。 */
    Map<java.util.UUID, Set<DayOfWeek>> workDays(Collection<java.util.UUID> userIds);
}
