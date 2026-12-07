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

    /** kunzz 里所有在职账号（有密码、没停用）的 ID。私聊和小群开的时候用它检查对方。 */
    Set<UUID> activeUserIds();

    /** 这些人里是 kunzz 在职账号的（和 activeUserIds 同一个意思，只查给定的 id）。 */
    Set<UUID> activeAmongColleagues(Collection<UUID> userIds);

    /** 名字或邮箱包含 query（不分大小写）的在职账号，按名字排，最多 limit 个。 */
    java.util.List<UserSummary> searchActive(String query, int limit);

    /** 这些人里开着「发送已读回执」的（默认开）。关了的人别人看不到他读没读，他也看不到别人的。 */
    Set<UUID> sharingReadReceipts(Collection<UUID> userIds);

    /** 是不是管理员（company_role = superadmin）。 */
    boolean isAdmin(UUID userId);
}
