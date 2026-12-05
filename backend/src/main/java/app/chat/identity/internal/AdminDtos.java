package app.chat.identity.internal;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;

/** 管理后台接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class AdminDtos {

    private AdminDtos() {
    }

    /** 等审核的申请。suggestedUsername 是按真名建议的、本公司还没人用的用户名，真名里没有英文字母时为空。 */
    record Application(UUID id, String displayName, String email, String locale, Instant appliedAt,
                       String suggestedUsername) {
    }

    /** 批准前改申请：不填的项不改。真名和邮箱先去掉前后空格再检查，真名 1–80 字、不能有控制字符。 */
    record EditApplicationRequest(
        @Size(min = 1, max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String displayName,
        @Email @Size(min = 3, max = 254) String email) {

        EditApplicationRequest {
            displayName = displayName == null ? null : displayName.trim();
            email = email == null ? null : email.trim();
        }
    }

    /** 批准时用的用户名（@ 前面那段）。先去掉前后空格、转小写，再要求 2–20 个小写字母或数字。 */
    record ApproveRequest(@NotBlank @Pattern(regexp = "[a-z0-9]{2,20}") String username) {

        ApproveRequest {
            username = username == null ? null : normalizeUsername(username);
        }
    }

    /** 批准结果。username 是完整的登录名（hms@kunzz）；mailSent 为假表示邮件没发出去（发送失败或收件人发得太多），稍后重发。 */
    record Approved(UUID userId, String username, boolean mailSent) {
    }

    /** 检查用户名：valid 是格式对不对，available 是格式对而且本公司没人用。 */
    record UsernameCheck(boolean valid, boolean available) {
    }

    /**
     * 员工列表的一行（能用的和停用的，不含等审核和被拒的）。
     * username 是完整的登录名（hms@kunzz），老账号还没有用户名时为空；status 是 active 或 disabled；
     * lastSignInAt 为空表示还没登录过；mustChangePassword 为真表示还没把临时密码改掉；avatarUrl 是头像照片的地址，没有照片时为空。
     */
    record Employee(UUID id, String displayName, String username, String email, String status, boolean superadmin,
                    boolean mustChangePassword, Instant lastSignInAt, Instant createdAt, String avatarUrl) {
    }

    /** 超级管理员改真名。先去掉前后空格，1–80 字、不能有控制字符。 */
    record RenameRequest(@NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String displayName) {

        RenameRequest {
            displayName = displayName == null ? null : displayName.trim();
        }
    }

    /** 给老账号补的用户名，规则和批准时一样。 */
    record UsernameRequest(@NotBlank @Pattern(regexp = "[a-z0-9]{2,20}") String username) {

        UsernameRequest {
            username = username == null ? null : normalizeUsername(username);
        }
    }

    /** 指定（true）或取消（false）超级管理员。 */
    record SuperadminRequest(@NotNull Boolean superadmin) {
    }

    /** 发邮件的操作的结果：mailSent 为假表示邮件没发出去（发送失败或收件人发得太多），操作照样生效。 */
    record MailResult(boolean mailSent) {
    }

    /** 补用户名的结果：username 是完整的登录名（chen@kunzz）。 */
    record UsernameAssigned(String username, boolean mailSent) {
    }

    /** 用户名去掉前后空格、转小写（HMS 和 hms 是同一个，登录时也是这样比的）。 */
    static String normalizeUsername(String username) {
        return username.trim().toLowerCase(Locale.ROOT);
    }
}
