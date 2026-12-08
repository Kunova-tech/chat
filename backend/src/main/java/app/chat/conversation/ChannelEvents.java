package app.chat.conversation;

import java.util.UUID;

/** 会话模块发出的频道事件。 */
public final class ChannelEvents {

    private ChannelEvents() {
    }

    /**
     * 频道马上被删（同一个事务里、频道和消息还在的时候同步发）。文件模块靠它记下这个频道的文件，提交后删掉。
     */
    public record ChannelDeleted(UUID conversationId, UUID teamId) {
    }
}
