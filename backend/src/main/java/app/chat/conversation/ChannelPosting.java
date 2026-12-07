package app.chat.conversation;

import java.util.UUID;

/**
 * 公告模式（频道的 post_policy = leaders）：只有负责人能发消息，也只有他们能在频道里发起会议。
 * 通话模块用它判断谁能「开会」；已经开着的会议谁都能进。
 */
public interface ChannelPosting {

    /** 能不能在这个会话里发消息。私聊、小群和普通频道里成员都能；看不到这个会话时返回 false。 */
    boolean canPost(UUID conversationId, UUID userId);
}
