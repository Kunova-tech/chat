package app.chat.conversation;

import java.util.Optional;
import java.util.UUID;

/**
 * 能不能看某个会话的内容：只看是不是会话成员，和团队角色无关（ADR-0010）。
 * 管理员也看不到自己不在里面的私聊。文件、搜索模块用这个接口判断。
 */
public interface ConversationAccess {

    boolean isMember(UUID conversationId, UUID userId);

    /** 会话属于哪个团队；会话不存在时为空。 */
    Optional<UUID> teamOf(UUID conversationId);
}
