package app.chat.team;

import java.util.Optional;
import java.util.UUID;

/** 别的模块（会话、文件、搜索）检查「这个人是不是这个团队的成员、什么角色」用这个接口。 */
public interface TeamMembership {

    Optional<Role> roleOf(UUID teamId, UUID userId);
}
