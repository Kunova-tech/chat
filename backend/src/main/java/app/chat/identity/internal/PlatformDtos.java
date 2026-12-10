package app.chat.identity.internal;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.UUID;

/** 「公司」页（超级管理员，ADR-0025）接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class PlatformDtos {

    private PlatformDtos() {
    }

    /**
     * 公司列表的一行。employeeCount 是员工数（能用的和停用的），adminCount 是能用的管理员数；
     * disabled 为真表示公司停用了；own 为真是超级管理员自己所在的公司（不能停用）。
     * 只有名字和人数，看不到员工和聊天。
     */
    record Company(UUID id, String name, int employeeCount, int adminCount, Instant createdAt, boolean disabled,
                   boolean own) {
    }

    /**
     * 开公司，同时建它的第一个管理员（直接能用，邮件发临时密码）。名字、真名先去掉前后空格；
     * 邮箱去掉前后空格（存的时候转小写）；电话、部门可以不填；locale 不填当 zh-CN。toString 不带个人资料。
     */
    record CreateCompanyRequest(
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String name,
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String adminName,
        @NotBlank @Email @Size(max = 254) String adminEmail,
        @Size(max = 32) @Pattern(regexp = Dtos.PHONE_RULE) String adminPhone,
        @Size(max = 64) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String adminDepartment,
        @Pattern(regexp = "zh-CN|en") String locale) {

        CreateCompanyRequest {
            name = Dtos.strip(name);
            adminName = Dtos.strip(adminName);
            adminEmail = Dtos.strip(adminEmail);
            adminPhone = Dtos.strip(adminPhone);
            adminDepartment = Dtos.strip(adminDepartment);
        }

        @Override
        public String toString() {
            return "CreateCompanyRequest[]";
        }
    }

    /** 给公司再加一个管理员（新账号），规则和开公司时的第一个管理员一样。toString 不带个人资料。 */
    record AddAdminRequest(
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String displayName,
        @NotBlank @Email @Size(max = 254) String email,
        @Size(max = 32) @Pattern(regexp = Dtos.PHONE_RULE) String phone,
        @Size(max = 64) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String department,
        @Pattern(regexp = "zh-CN|en") String locale) {

        AddAdminRequest {
            displayName = Dtos.strip(displayName);
            email = Dtos.strip(email);
            phone = Dtos.strip(phone);
            department = Dtos.strip(department);
        }

        @Override
        public String toString() {
            return "AddAdminRequest[]";
        }
    }

    /**
     * 公司的一个管理员：超级管理员只看得到名字、邮箱、状态（active / disabled）、换没换过自己的密码、最后登录时间。
     * passwordSet 为假时可以重发临时密码。platformAdmin 为真是超级管理员，不能在「公司」页取消他的管理员。
     */
    record CompanyAdmin(UUID id, String displayName, String email, String status, boolean passwordSet,
                        Instant lastSignInAt, Instant createdAt, boolean platformAdmin) {
    }

    /** 新建的管理员和登录信息邮件有没有发出去（为假就在管理员列表里点「重发临时密码」）。 */
    record NewAdmin(CompanyAdmin admin, boolean mailSent) {
    }

    /** 开公司的结果：公司、它的第一个管理员、邮件有没有发出去。 */
    record CreatedCompany(Company company, CompanyAdmin admin, boolean mailSent) {
    }
}
