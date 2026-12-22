package app.chat.identity;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * 别的模块查用户名字和邮箱用这个接口，不要直接查 users 表。
 * 公司之间完全隔开（ADR-0025）：找人、开聊天、看在线、发邀请都只在「和 viewer 同一家公司」里找，
 * 所以这几个方法都要带上是谁在看（viewer）。
 */
public interface UserDirectory {

    Optional<UserSummary> find(UUID userId);

    Map<UUID, UserSummary> findAll(Collection<UUID> userIds);

    /** 这些人里现在能用的（账号没停用、公司没停用），不管哪家公司。推送通知只发给他们。 */
    Set<UUID> activeAmong(Collection<UUID> userIds);

    /** 和 viewer 同一家公司的在职账号（有密码、没停用、公司没停用）的 ID。viewer 自己在职就也在里面。 */
    Set<UUID> colleagueIds(UUID viewer);

    /** userIds 里和 viewer 同一家公司的在职账号（和 colleagueIds 同一个意思，只查给定的 id）。 */
    Set<UUID> colleaguesAmong(UUID viewer, Collection<UUID> userIds);

    /** 和 viewer 同一家公司、名字或邮箱包含 query（不分大小写）的在职账号，按名字排，最多 limit 个。 */
    List<UserSummary> searchColleagues(UUID viewer, String query, int limit);

    /** 两个账号是不是同一家公司的（不管能不能用）。 */
    boolean sameCompany(UUID a, UUID b);

    /** 是不是公司管理员（company_role = superadmin，只管自己公司）。 */
    boolean isAdmin(UUID userId);

    /** 一家公司里在职的管理员。 */
    List<UUID> companyAdmins(UUID companyId);

    /** 部门属于哪家公司；没有这个部门是空。部门频道检查「是不是管理员自己公司的部门」用。 */
    Optional<UUID> departmentCompany(UUID departmentId);

    /** 部门里在职的人（没停用），按名字排。给部门选了频道时把他们加进去用。 */
    List<UUID> departmentMembers(UUID departmentId);
}
