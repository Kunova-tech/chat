package app.chat.identity.internal;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

/** 管理后台接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class AdminDtos {

    private AdminDtos() {
    }

    /** 等审核的申请。 */
    record Application(UUID id, String displayName, String email, String locale, Instant appliedAt) {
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

    /** 批准结果。mailSent 为假表示邮件没发出去（发送失败或收件人发得太多），稍后重发。 */
    record Approved(UUID userId, boolean mailSent) {
    }

    /**
     * 员工列表的一行（能用的和停用的，不含等审核和被拒的）。email 也是他登录用的；
     * status 是 active 或 disabled；lastSignInAt 为空表示还没登录过；
     * passwordSet 为假表示还没设密码（批准后还没用设密码链接）；avatarUrl 是头像照片的地址，没有照片时为空。
     * department、jobTitle、phone 是资料卡上的部门、职位、电话，没填时为空。
     */
    record Employee(UUID id, String displayName, String email, String status, boolean superadmin,
                    boolean passwordSet, Instant lastSignInAt, Instant createdAt, String avatarUrl,
                    String department, String jobTitle, String phone) {
    }

    /**
     * 管理员改资料卡：三项一起交，不填或空白是清空。先去掉前后空格；部门、职位最多 64 字、不能有控制字符，
     * 电话规则同自己改（Dtos.PHONE_RULE）。
     */
    record ProfileRequest(
        @Size(max = 64) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String department,
        @Size(max = 64) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String jobTitle,
        @Size(max = 32) @Pattern(regexp = Dtos.PHONE_RULE) String phone) {

        ProfileRequest {
            department = Dtos.strip(department);
            jobTitle = Dtos.strip(jobTitle);
            phone = Dtos.strip(phone);
        }
    }

    /**
     * 管理员直接添加员工：真名和邮箱规则同申请（先去掉前后空格），locale 不填当 zh-CN。
     * toString 不带真名和邮箱，免得不小心打进日志。
     */
    record AddEmployeeRequest(
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String displayName,
        @NotBlank @Email @Size(max = 254) String email,
        @Pattern(regexp = "zh-CN|en") String locale) {

        AddEmployeeRequest {
            displayName = displayName == null ? null : displayName.trim();
            email = email == null ? null : email.trim();
        }

        @Override
        public String toString() {
            return "AddEmployeeRequest[]";
        }
    }

    /** 管理员改员工的登录邮箱。toString 不带邮箱。 */
    record ChangeEmailRequest(@NotBlank @Email @Size(max = 254) String email) {

        ChangeEmailRequest {
            email = email == null ? null : email.trim();
        }

        @Override
        public String toString() {
            return "ChangeEmailRequest[]";
        }
    }

    /** 添加员工或改邮箱的结果：员工的新样子，和邮件有没有发出去（为假就在员工列表里点「发设置密码链接」重发）。 */
    record EmployeeMail(Employee employee, boolean mailSent) {
    }

    /** 管理员改真名。先去掉前后空格，1–80 字、不能有控制字符。 */
    record RenameRequest(@NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String displayName) {

        RenameRequest {
            displayName = displayName == null ? null : displayName.trim();
        }
    }

    /** 指定（true）或取消（false）管理员。 */
    record SuperadminRequest(@NotNull Boolean superadmin) {
    }

    /** 发邮件的操作的结果：mailSent 为假表示邮件没发出去（发送失败或收件人发得太多），操作照样生效。 */
    record MailResult(boolean mailSent) {
    }
}
