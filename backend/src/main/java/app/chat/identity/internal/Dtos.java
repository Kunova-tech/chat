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

    /**
     * 真名里不能有控制字符（换行、制表符、NEL 等 Cc 类）、Unicode 的分行和分段符，以及改变文字方向的字符
     * （U+202A–U+202E、U+2066–U+2069）：真名会写进邮件和通知，不能让它多出一行，也不能让后面的字倒过来显示。
     * 申请、批准前改申请、超级管理员改名都用这条。
     */
    static final String NO_CONTROL_CHARS = "[^\\p{Cc}\\p{Zl}\\p{Zp}\\x{202A}-\\x{202E}\\x{2066}-\\x{2069}]*";

    /** 申请加入公司。真名和邮箱先去掉前后空格再检查，真名 1–80 字、不能有控制字符。 */
    record ApplyRequest(
        @NotBlank @Size(max = 80) @Pattern(regexp = NO_CONTROL_CHARS) String displayName,
        @NotBlank @Email @Size(max = 254) String email,
        @Pattern(regexp = "zh-CN|en") String locale,
        @NotBlank String policyVersion) {

        ApplyRequest {
            displayName = displayName == null ? null : displayName.trim();
            email = email == null ? null : email.trim();
        }
    }

    /**
     * username 写「用户名@公司ID」；还没有用户名的老账号写邮箱。
     * 密码最长 128 字（设密码时就是这个上限）：太长的直接 400，不拿去算 Argon2。
     */
    record LoginRequest(@NotBlank @Size(max = 254) String username, @NotBlank @Size(max = 128) String password) {
    }

    /** 忘记密码：username 的写法和登录一样。 */
    record ForgotPasswordRequest(@NotBlank @Size(max = 254) String username) {
    }

    record ResetPasswordRequest(@NotBlank String token, @NotBlank @Size(min = 10, max = 128) String password) {
    }

    record ChangePasswordRequest(@NotBlank String currentPassword,
                                 @NotBlank @Size(min = 10, max = 128) String newPassword) {
    }

    /** 用临时密码登录以后设自己的密码：刚用临时密码登录过，所以不用再填一遍。 */
    record InitialPasswordRequest(@NotBlank @Size(min = 10, max = 128) String newPassword) {
    }

    /** 自己能改的只有语言和深浅色；请求里多出来的字段（比如以前的 displayName）不管。 */
    record UpdateMeRequest(
        @Pattern(regexp = "zh-CN|en") String locale,
        @Pattern(regexp = "system|dark|light") String theme) {
    }

    record ConsentRequest(@NotBlank String policyVersion) {
    }

    record PolicyResponse(String version) {
    }

    /** 申请页显示的公司信息，匿名能看。 */
    record CompanyInfo(String code, String name) {
    }

    /**
     * 当前登录的人。username 是完整的登录名（hms@kunzz），老账号还没有时为空；
     * companyCode 是公司ID（登录名 @ 后面那段，老账号没有用户名时也有）；role 是 superadmin（公司超级管理员）或 employee；mustChangePassword 为真表示还在用临时密码。
     * avatarUrl 是头像照片的地址，没有照片时为空。
     */
    record Me(UUID id, String email, String displayName, String locale, String theme, boolean policyAccepted,
              String username, String companyName, String companyCode, boolean mustChangePassword, String role,
              boolean platformAdmin, String avatarUrl) {
    }

    /** 换了头像以后的新地址。 */
    record Avatar(String avatarUrl) {
    }
}
