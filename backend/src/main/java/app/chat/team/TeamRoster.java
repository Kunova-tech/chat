package app.chat.team;

import java.util.Collection;
import java.util.UUID;

/**
 * 从频道里管团队成员（ADR-0019 补充）：在频道里拉了不在团队的人，他就一起进团队。在频道里移人只移出频道，不会移出团队。
 * 权限由调用方（会话模块）查好：只有团队负责人和公司管理员能这样做。进出团队照常发 TeamEvents。
 */
public interface TeamRoster {

    /** 把这些人作为普通成员加进团队（已经在里面的不动）。每个人都得是在职同事，不然 400。 */
    void addFromChannel(UUID teamId, UUID actorId, Collection<UUID> userIds);
}
