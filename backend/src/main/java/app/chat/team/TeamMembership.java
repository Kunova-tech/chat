package app.chat.team;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** 别的模块（会话、文件、搜索）检查「这个人是不是这个团队的成员、什么角色」用这个接口。 */
public interface TeamMembership {

    Optional<Role> roleOf(UUID teamId, UUID userId);

    /** 团队所有成员的 ID。 */
    List<UUID> memberIds(UUID teamId);

    /** 团队的名字（团队 id → 名字）；已经不存在的团队不在结果里。动态模块显示「你被加进了团队」用。 */
    java.util.Map<UUID, String> names(java.util.Collection<UUID> teamIds);

    /** 一家公司所有的团队（id → 名字，按名字排）。贴纸编辑选「哪些团队能用这个贴纸包」用。 */
    java.util.Map<UUID, String> companyTeams(UUID companyId);

    /** 这个人在哪些团队里。 */
    java.util.Set<UUID> teamIdsOf(UUID userId);
}
