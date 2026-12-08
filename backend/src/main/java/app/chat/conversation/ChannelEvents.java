package app.chat.conversation;

import java.util.UUID;

/** 会话模块发出的频道和群事件。 */
public final class ChannelEvents {

    private ChannelEvents() {
    }

    /**
     * 频道马上被删（同一个事务里、频道和消息还在的时候同步发）。文件模块靠它记下这个频道的文件，提交后删掉。
     */
    public record ChannelDeleted(UUID conversationId, UUID teamId) {
    }

    /**
     * 小群（群组）马上被群主解散（同一个事务里、群和消息还在的时候同步发）。文件模块记下群里的文件，提交后删掉。
     */
    public record ChatDeleted(UUID conversationId) {
    }
}
