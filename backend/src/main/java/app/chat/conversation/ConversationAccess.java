package app.chat.conversation;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * 能不能看某个会话的内容：只看是不是会话成员，和团队角色无关（ADR-0010）。
 * 管理员也看不到自己不在里面的私聊。文件、搜索模块用这个接口判断。
 */
public interface ConversationAccess {

    boolean isMember(UUID conversationId, UUID userId);

    /**
     * 他是不是这个频道所在团队的成员（聊天没有团队，返回 false）。
     * 用来决定「不是会话成员」时回 403（在团队里、只是没进这个频道）还是 404（连团队都不在，当它不存在）。
     */
    boolean isTeamMember(UUID conversationId, UUID userId);

    /** 会话属于哪个团队；频道才有团队，私聊和小群（聊天）、不存在的会话都返回空。 */
    Optional<UUID> teamOf(UUID conversationId);

    /** 会话类型 channel / group / dm；会话不存在时为空。 */
    Optional<String> typeOf(UUID conversationId);

    /** 会话的所有成员（先加入的在前）。通话模块用它决定给谁响铃、把通话状态推给谁。 */
    List<UUID> memberIds(UUID conversationId);

    /** 他所在的所有会话 id（日历用它找「发给这些频道、聊天」的事件）。 */
    List<UUID> conversationIdsOf(UUID userId);

    /** 会话的基本信息：类型、名字（私聊没有）、所在团队（聊天没有）。不存在的会话不在结果里。 */
    Map<UUID, ConversationBrief> briefs(Collection<UUID> conversationIds);

    /** type 是 channel / group / dm；name 私聊为 null，小群可能为 null；teamId 只有频道有。 */
    record ConversationBrief(UUID id, String type, String name, UUID teamId) {
    }
}
