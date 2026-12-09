package app.chat.conversation;

import java.time.Instant;
import java.util.UUID;

/**
 * 会话里的会议卡片（2026-12 改版）：日历里建了一个关联这个会话的事件，会话里留一条系统消息，
 * 大家在聊天里就看得到标题、时间，点「加入日历」接受邀请。日历模块建好事件后调用。
 */
public interface MeetingCards {

    /** 卡片上显示的东西：事件 id、标题、开始结束、是不是全天、是不是线上会议 */
    record Meeting(UUID eventId, String title, Instant startsAt, Instant endsAt, boolean allDay, boolean online) {
    }

    /** 在会话里留一张会议卡片，发送人是组织者。会话已经没人时什么都不做 */
    void post(UUID conversationId, UUID organizerId, Meeting meeting);
}
