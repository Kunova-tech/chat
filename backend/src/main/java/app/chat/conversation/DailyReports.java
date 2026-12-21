package app.chat.conversation;

import java.util.List;
import java.util.UUID;

/**
 * 日报（部门频道上的开关，V70）：开了的部门，部门里在职的人每个工作日 17:30 收到提醒，点开是部门频道。
 * 通知模块按每个人的时区定时间、发提醒；这里只回答「现在谁该收日报提醒」。
 */
public interface DailyReports {

    /** 一个该收日报提醒的人，和他要去写日报的频道。 */
    record Recipient(UUID userId, UUID channelId, UUID teamId, String channelName) {
    }

    /** 所有开了日报的部门里在职的人（还在那个频道里的；被移出去的不提醒）。 */
    List<Recipient> recipients();
}
