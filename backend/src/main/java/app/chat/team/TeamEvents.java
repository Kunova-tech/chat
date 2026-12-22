package app.chat.team;

import java.util.List;
import java.util.UUID;

/**
 * team 模块发出的事件（同步，在同一个事务里处理）。
 * 会话模块靠它们建默认频道、把新成员加进去、把离开的人移出团队的频道；team 模块不依赖会话模块。
 */
public final class TeamEvents {

    private TeamEvents() {
    }

    /** 新建了团队。creatorId 是建团队的管理员（不一定是成员），creatorLocale 用来决定默认频道的名字。 */
    public record TeamCreated(UUID teamId, UUID creatorId, String creatorLocale) {
    }

    /**
     * 有人加入团队（建团队时给的成员、负责人也算）。onCreate 为 true 表示是建团队时一起加进来的，
     * 会话模块不为他们在默认频道留「加入了」的提示。
     */
    public record MemberJoined(UUID teamId, UUID userId, Role role, boolean onCreate) {
    }

    /** 团队变了（改名、换图标、进人、出人、角色变了）：userIds 是要刷新团队信息的人。一次加几个人只发一次。 */
    public record TeamChanged(UUID teamId, List<UUID> userIds) {
    }

    /** 有人被管理员移出团队。 */
    public record MemberRemoved(UUID teamId, UUID userId) {
    }

    /**
     * 团队马上要被删除。在删除之前、同一个事务里发出：会话模块通知频道成员，文件模块据此删掉硬盘上的文件。
     * memberIds 是删除时团队里的所有成员。
     */
    public record TeamDeleted(UUID teamId, List<UUID> memberIds) {
    }
}
