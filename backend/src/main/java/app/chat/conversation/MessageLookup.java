package app.chat.conversation;

import java.util.Collection;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 按消息 id 现查一条消息的几个字段，动态模块列表里显示「消息开头」用，不存正文。
 * 不检查谁能看：调用方要自己确认他是会话成员（{@link ConversationAccess#isMember}）。
 */
public interface MessageLookup {

    /** 不存在（已被删光）的消息不在结果里。撤回了的 deleted 为 true、preview 为空字符串。 */
    Map<UUID, MessageBrief> briefs(Collection<UUID> messageIds);

    /** 这些消息里，这个人只对自己删掉了的、或者清空聊天记录时一起清掉了的。 */
    Set<UUID> hiddenFrom(UUID userId, Collection<UUID> messageIds);

    /**
     * preview 是正文开头一段（压掉多余空白，最多 140 字符再加「…」），只有附件时为空字符串。
     * voiceMs 是语音消息的时长（毫秒），不是语音为 null；roundMs 是圆形视频消息的时长，不是为 null。
     * 贴纸消息 sticker 为 true，preview 是贴纸配的 emoji（可能为空）。
     */
    record MessageBrief(UUID id, UUID conversationId, long seq, UUID senderId, String preview, boolean deleted,
                        int attachmentCount, Integer voiceMs, Integer roundMs, boolean sticker) {
    }
}
