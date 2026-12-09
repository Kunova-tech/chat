package app.chat.calendar;

import java.time.Instant;
import java.util.Collection;
import java.util.Set;

/** 通知模块问：这些人里谁正在专注时间里、并且选了「不推送通知」。 */
public interface CalendarStatus {

    /** userIds 里此刻（at）在专注时间、开了不推送的那些人。 */
    Set<java.util.UUID> mutedAt(Collection<java.util.UUID> userIds, Instant at);
}
