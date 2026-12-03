package app.chat.team;

import java.util.UUID;

/**
 * team 模块发出的事件（同步，在同一个事务里处理）。
 * 会话模块靠它们建默认频道、把新成员加进去、把离开的人移出所有会话；team 模块不依赖会话模块。
 */
public final class TeamEvents {

    private TeamEvents() {
    }

    /** 新建了团队。creatorLocale 用来决定默认频道的名字。 */
    public record TeamCreated(UUID teamId, UUID creatorId, String creatorLocale) {
    }

    /** 有人加入团队（包括创建人自己）。 */
    public record MemberJoined(UUID teamId, UUID userId, Role role) {
    }

    /** 有人退出或被移出团队。 */
    public record MemberRemoved(UUID teamId, UUID userId) {
    }

    /** 团队马上要被删除（最后一个人退出时）。在删除之前、同一个事务里发出，文件模块据此删掉硬盘上的文件。 */
    public record TeamDeleted(UUID teamId) {
    }
}
