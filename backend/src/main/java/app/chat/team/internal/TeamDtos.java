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

    record Member(UUID userId, String displayName, String email, String role, Instant joinedAt) {
    }

    record Invite(UUID id, String role, String status, Instant expiresAt, Integer maxUses, int usedCount,
                  Instant createdAt, String createdByName, String url) {
    }

    record InvitePreview(String teamName, String inviterName, String role, int memberCount) {
    }
}
