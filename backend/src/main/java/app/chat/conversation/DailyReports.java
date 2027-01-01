package app.chat.conversation;

import java.time.LocalTime;
import java.util.List;
import java.util.UUID;

/**
 * 日报（部门频道上的开关，V70）：开了的部门，部门里在职的人在自己的上班日到点（部门自己定，默认 17:30，V71）收到提醒，点开是部门频道。
 * 通知模块按每个人的上班日和时区定时间、发提醒；这里只回答「现在谁该收日报提醒」。
 */
public interface DailyReports {

    /** 一个该收日报提醒的人，他要去写日报的频道，和几点提醒（按他自己的时区）。 */
    record Recipient(UUID userId, UUID channelId, UUID teamId, String channelName, LocalTime at) {
    }

    /** 所有开了日报的部门里在职的人（还在那个频道里的；被移出去的不提醒）。在几个部门的人每个部门一条。 */
    List<Recipient> recipients();
}
