package app.chat.team.internal;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

/** 团队接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class TeamDtos {

    private TeamDtos() {
    }

    record TeamNameRequest(@NotBlank @Size(max = 80) String name) {
    }

    record RoleRequest(@NotBlank @Pattern(regexp = "admin|member|guest") String role) {
    }

    record CreateInviteRequest(
        @NotBlank @Pattern(regexp = "member|guest") String role,
        @NotNull @Min(1) @Max(720) Integer expiresInHours,
        @Min(1) @Max(1000) Integer maxUses) {
    }

    record Team(UUID id, String name, String role, int memberCount) {
    }

    /** avatarUrl 是头像照片的地址，没有照片时为空。 */
    record Member(UUID userId, String displayName, String email, String role, Instant joinedAt, String avatarUrl) {
    }

    record Invite(UUID id, String role, String status, Instant expiresAt, Integer maxUses, int usedCount,
                  Instant createdAt, String createdByName, String url) {
    }

    /** alreadyMember：登录了才有值，告诉页面「你已经在这个团队里」；teamId 用来直接打开 */
    record InvitePreview(String teamName, String inviterName, String role, int memberCount, UUID teamId,
                         Boolean alreadyMember) {
    }
}
