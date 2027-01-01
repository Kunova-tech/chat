package app.chat.identity.internal;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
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
                   boolean own, CompanyAios aios) {
    }

    /**
     * 公司连着 AIOS 的哪个集团（group）或公司（company），是哪个商户的（升级后第一次更新之前 merchant 两个字段是 null）；没连着整个是 null。
     * departmentCount 是现在跟着 AIOS 的部门数；problem 是现在拿不到名单的原因，拿得到是 null；
     * problemSeen 是这个问题已经点过「先留着」。
     */
    record CompanyAios(String entityId, String entityType, String entityName, String merchantId, String merchantName,
                       int departmentCount, Instant lastOkAt, String problem, boolean problemSeen) {
    }

    /**
     * 「所有公司」页看 AIOS：configured 是这台服务器填了 AIOS（新公司只能从里面开）；problem 是现在拿不到名单的原因，
     * 拿不到时 merchants 是空的。
     */
    record AiosDirectory(boolean configured, String problem, List<AiosMerchant> merchants) {
    }

    /** status：pending 老板还没激活账号、active、disabled 停用了。 */
    record AiosMerchant(String id, String name, String status, List<AiosEntity> entities) {
    }

    /** companies 是集团下面几家公司的名字；departmentCount 是 AIOS 那边的部门数；companyId 是开给了 chat 的哪家公司，还没开是 null。 */
    record AiosEntity(String id, String type, String name, List<String> companies, int departmentCount, UUID companyId) {
    }

    record ConnectRequest(@NotBlank @Size(max = 64) String entityId) {
    }

    /**
     * 开公司，同时建它的第一个管理员（直接能用，邮件发临时密码）。名字、真名先去掉前后空格；
     * 邮箱去掉前后空格（存的时候转小写）；电话、部门可以不填；locale 不填当 zh-CN。toString 不带个人资料。
     * aiosEntityId 是开给 AIOS 的哪个集团或公司：服务器填了 AIOS 就一定要有。
     */
    record CreateCompanyRequest(
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String name,
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String adminName,
        @NotBlank @Email @Size(max = 254) String adminEmail,
        @Size(max = 32) @Pattern(regexp = Dtos.PHONE_RULE) String adminPhone,
        @Size(max = 64) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String adminDepartment,
        @Pattern(regexp = "zh-CN|en") String locale,
        @Size(max = 64) String aiosEntityId) {

        CreateCompanyRequest {
            name = Dtos.strip(name);
            adminName = Dtos.strip(adminName);
            adminEmail = Dtos.strip(adminEmail);
            adminPhone = Dtos.strip(adminPhone);
            adminDepartment = Dtos.strip(adminDepartment);
            aiosEntityId = Dtos.emptyToNull(Dtos.strip(aiosEntityId));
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
