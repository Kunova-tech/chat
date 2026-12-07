package app.chat.conversation;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** 会话模块发出的消息事件。通知模块靠它决定给谁发推送、什么时候清掉通知；会话模块不依赖通知模块。 */
public final class MessageEvents {

    private MessageEvents() {
    }

    /**
     * 有一条新消息（事务提交后才处理）。
     *
     * @param teamId     频道所在的团队；私聊和小群不属于团队，为 null
     * @param recipients 除了发消息的人以外的会话成员，值是他对这个会话的通知设置：all / mentions / none
     * @param preview    正文开头一段，只用于通知；附件消息没有正文时为空字符串
     * @param callKind   普通消息为 null；未接来电的通话记录是 voice / video，通知文字用「未接来电」
     */
    public record MessagePosted(UUID messageId, UUID teamId, UUID conversationId, String conversationType,
                                String conversationName, long seq, UUID senderId, String preview,
                                int attachmentCount, Set<UUID> mentionIds, boolean mentionsAll,
                                Map<UUID, String> recipients, String callKind) {
    }

    /**
     * 有人把一个会话读到了更后面（事务提交后才处理）。通知模块靠它让这个人手机上那个会话的通知消失。
     * 读到的位置没往前走时不发。
     */
    public record ConversationRead(UUID conversationId, UUID userId, long lastReadSeq) {
    }
}
