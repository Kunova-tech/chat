package app.chat.identity;

import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/** 别的模块查用户名字和邮箱用这个接口，不要直接查 users 表。 */
public interface UserDirectory {

    Optional<UserSummary> find(UUID userId);

    Map<UUID, UserSummary> findAll(Collection<UUID> userIds);

    /** 这些人里现在能用的（账号没停用、公司没停用）。推送通知只发给他们。 */
    Set<UUID> activeAmong(Collection<UUID> userIds);
}
