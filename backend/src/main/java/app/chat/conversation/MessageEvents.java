package app.chat.conversation;

import java.util.List;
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
     * @param replyToSenderId 回复（引用）的是谁的消息；不是回复为 null
     * @param voiceMs    语音消息的时长（毫秒），通知文字写「语音 0:12」；不是语音为 null
     * @param roundMs    圆形视频消息的时长（毫秒），通知文字写「视频消息 0:12」；不是圆形视频为 null
     * @param sticker    是贴纸消息：这时 preview 是贴纸配的 emoji（可能为空），通知文字写「贴纸」
     */
    public record MessagePosted(UUID messageId, UUID teamId, UUID conversationId, String conversationType,
                                String conversationName, long seq, UUID senderId, String preview,
                                int attachmentCount, Set<UUID> mentionIds, boolean mentionsAll,
                                Map<UUID, String> recipients, String callKind, UUID replyToSenderId,
                                Integer voiceMs, Integer roundMs, boolean sticker) {
    }

    /**
     * 有人编辑了自己的消息（事务提交后才处理）：message 是改过以后的样子，seq 还是消息原来的号，replyToSenderId 不带（null）。
     * 单独一个事件，不发 MessagePosted：通知模块照样提醒，动态模块不因为编辑再记一条。内容没变、撤回、补链接卡片都不发。
     */
    public record MessageEdited(MessagePosted message) {
    }

    /**
     * 有人把一个会话读到了更后面（事务提交后才处理）。通知模块靠它让这个人手机上那个会话的通知消失。
     * 读到的位置没往前走时不发。
     */
    public record ConversationRead(UUID conversationId, UUID userId, long lastReadSeq) {
    }

    /**
     * 有人给一条消息加了表情（事务提交后才处理；取消表情发 ReactionRemoved）。动态模块靠它告诉消息的作者。
     * teamId 是频道所在的团队，聊天为 null；seq 是那条消息的号，用来跳过去。
     */
    public record ReactionAdded(UUID messageId, UUID conversationId, UUID teamId, long seq, UUID authorId,
                                UUID reactorId, String emoji) {
    }

    /**
     * 有人取消了自己在一条消息上的表情（事务提交后才处理；换成别的表情不发，那是 ReactionAdded）。
     * 动态模块靠它把作者那里「某某回应了你」的条目删掉。
     */
    public record ReactionRemoved(UUID messageId, UUID authorId, UUID reactorId, String emoji) {
    }

    /**
     * 有人只对自己删掉了几条消息（messageIds），或者清空了聊天记录（clearedUpTo > 0，号不超过它的都算删掉；
     * 这时 messageIds 为空）。事务提交后才处理；动态模块靠它把这个人和这些消息有关的条目去掉。
     */
    public record MessagesHidden(UUID conversationId, UUID userId, List<UUID> messageIds, long clearedUpTo) {
    }
}
