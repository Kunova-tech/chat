package app.chat.team;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/** 别的模块（会话、文件、搜索）检查「这个人是不是这个团队的成员、什么角色」用这个接口。 */
public interface TeamMembership {

    Optional<Role> roleOf(UUID teamId, UUID userId);

    /** 团队所有成员的 ID。 */
    List<UUID> memberIds(UUID teamId);

    /** 和这个人同在至少一个团队里的所有人（不含他自己）。用于在线状态推送。 */
    Set<UUID> teammatesOf(UUID userId);
}
