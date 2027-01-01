package app.chat.team.internal;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** 团队接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class TeamDtos {

    private TeamDtos() {
    }

    record TeamNameRequest(@NotBlank @Size(max = 80) String name) {
    }

    /** memberIds 是初始成员，leaderIds 是初始负责人（也是成员）；都可以不给。 */
    record CreateTeamRequest(@NotBlank @Size(max = 80) String name,
                             @Size(max = 500) List<@NotNull UUID> memberIds,
                             @Size(max = 500) List<@NotNull UUID> leaderIds) {
    }

    /** 拖着排好的团队顺序（我所在的团队 id，从上到下）。 */
    record TeamOrderRequest(@NotNull @Size(max = 1000) List<@NotNull UUID> ids) {
    }

    /** teams.order 事件：自己的团队现在的顺序 */
    record TeamOrder(List<UUID> ids) {
    }

    record RoleRequest(@NotBlank @Pattern(regexp = "admin|member") String role) {
    }

    record AddMembersRequest(@NotEmpty @Size(max = 500) List<@NotNull UUID> userIds,
                             @NotBlank @Pattern(regexp = "admin|member") String role) {
    }

    /** role 是我在团队里的角色；管理员不是成员时没有。iconUrl 是团队图标（logo）的地址，没有图标时为空。 */
    record Team(UUID id, String name, String role, int memberCount, String iconUrl) {
    }

    /** 管理员看的团队列表。 */
    record AdminTeam(UUID id, String name, int memberCount, List<Leader> leaders, String iconUrl) {
    }

    record Leader(UUID id, String displayName) {
    }

    /** avatarUrl 是头像照片的地址，没有照片时为空。department 是主部门，departments 是他在的所有部门（主部门在第一个）。 */
    record Member(UUID userId, String displayName, String email, String role, Instant joinedAt, String avatarUrl,
                  app.chat.identity.Department department, List<app.chat.identity.Department> departments) {
    }
}
