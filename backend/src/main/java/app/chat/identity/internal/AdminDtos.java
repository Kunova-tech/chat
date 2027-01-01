package app.chat.identity.internal;

import app.chat.identity.Department;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** 管理后台接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class AdminDtos {

    private AdminDtos() {
    }

    /**
     * 员工列表的一行（能用的和停用的，不含等审核和被拒的）。email 也是他登录用的；
     * status 是 active 或 disabled；lastSignInAt 为空表示还没登录过；
     * passwordSet 为假表示还没换成自己的密码（还在用临时密码，或者老账号从没设过密码）；avatarUrl 是头像照片的地址，没有照片时为空。
     * department 是主部门（中英文名），departments 是他在的所有部门（主部门在第一个），phone 是电话，没填时为空。
     * platformAdmin 为真是超级管理员（ADR-0025）：公司管理员不能停用、删除他，不能取消他的管理员，不能改他的邮箱。
     */
    record Employee(UUID id, String displayName, String email, String status, boolean superadmin,
                    boolean passwordSet, Instant lastSignInAt, Instant createdAt, String avatarUrl,
                    Department department, List<Department> departments, String phone, boolean platformAdmin) {
    }

    /**
     * 管理员改资料卡：两项一起交，不填或空白是清空。先去掉前后空格；电话规则同自己改（Dtos.PHONE_RULE）。
     * 部门交 departmentIds：他在的所有部门，第一个是主部门，空的是不在任何部门。
     * 没交 departmentIds 的是以前的页面，只认得一个部门，交的是部门名 department（最多 64 字、不能有控制字符）：换掉主部门，别的部门留着。
     */
    record ProfileRequest(
        @Size(max = 50) List<@NotNull UUID> departmentIds,
        @Size(max = 64) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String department,
        @Size(max = 32) @Pattern(regexp = Dtos.PHONE_RULE) String phone) {

        ProfileRequest {
            department = Dtos.strip(department);
            phone = Dtos.strip(phone);
        }
    }

    /**
     * 管理员添加员工：真名 1–80 字、不能有控制字符，邮箱（都先去掉前后空格），locale 不填当 zh-CN。
     * 电话、部门可以不填，规则同 ProfileRequest。toString 不带个人资料，免得不小心打进日志。
     */
    record AddEmployeeRequest(
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String displayName,
        @NotBlank @Email @Size(max = 254) String email,
        @Pattern(regexp = "zh-CN|en") String locale,
        @Size(max = 32) @Pattern(regexp = Dtos.PHONE_RULE) String phone,
        @Size(max = 64) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String department) {

        AddEmployeeRequest {
            displayName = displayName == null ? null : displayName.trim();
            email = email == null ? null : email.trim();
            phone = Dtos.strip(phone);
            department = Dtos.strip(department);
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

    /** 添加员工或改邮箱的结果：员工的新样子，和邮件有没有发出去（为假就在员工列表里点「重发临时密码」）。 */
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
