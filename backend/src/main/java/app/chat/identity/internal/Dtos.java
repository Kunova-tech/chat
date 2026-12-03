package app.chat.identity.internal;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.UUID;

/** 账号接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class Dtos {

    private Dtos() {
    }

    record RegisterRequest(
        @NotBlank @Email @Size(max = 254) String email,
        @NotBlank @Size(min = 10, max = 128) String password,
        @NotBlank @Size(max = 64) String displayName,
        @NotBlank String policyVersion,
        @Pattern(regexp = "zh-CN|en") String locale,
        /** 验证邮箱后回到哪里。只接受邀请链接，避免邮件里出现任意跳转 */
        @Pattern(regexp = "/invite/[A-Za-z0-9_-]{16,128}") String next) {
    }

    record LoginRequest(@NotBlank String email, @NotBlank String password) {
    }

    record EmailRequest(@NotBlank @Email String email) {
    }

    record TokenRequest(@NotBlank String token) {
    }

    record ResetPasswordRequest(@NotBlank String token, @NotBlank @Size(min = 10, max = 128) String password) {
    }

    record ChangePasswordRequest(@NotBlank String currentPassword,
                                 @NotBlank @Size(min = 10, max = 128) String newPassword) {
    }

    record UpdateMeRequest(
        @Size(min = 1, max = 64) String displayName,
        @Pattern(regexp = "zh-CN|en") String locale,
        @Pattern(regexp = "system|dark|light") String theme) {
    }

    record ConsentRequest(@NotBlank String policyVersion) {
    }

    record PolicyResponse(String version) {
    }

    record Me(UUID id, String email, String displayName, String locale, String theme, boolean policyAccepted) {
    }
}
