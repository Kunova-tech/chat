package app.chat.identity.internal;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.UUID;

/** 平台后台接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class PlatformDtos {

    private PlatformDtos() {
    }

    /** 公司 ID：小写字母、数字和 -，2–20 字，不能以 - 开头。不转小写：写成大写的直接算不合格。 */
    static final String COMPANY_CODE = "[a-z0-9][a-z0-9-]{1,19}";

    /**
     * 平台后台公司列表的一行。employeeCount 是员工数（能用的和停用的，不含等审核和被拒的），
     * pendingCount 是等审核的申请数，disabled 为真表示公司停用了。
     */
    record Company(UUID id, String code, String name, int employeeCount, int pendingCount, boolean disabled) {
    }

    /**
     * 建公司，同时建第一个超级管理员（不用审核，直接发临时密码）。公司 ID 和真名先去掉前后空格，邮箱转小写；
     * adminUsername 不填就按真名建议，真名里没有英文字母时要自己填。
     */
    record CreateCompanyRequest(
        @NotBlank @Pattern(regexp = COMPANY_CODE) String code,
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String name,
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String adminName,
        @NotBlank @Email @Size(max = 254) String adminEmail,
        @Pattern(regexp = "[a-z0-9]{2,20}") String adminUsername,
        @Pattern(regexp = "zh-CN|en") String locale) {

        CreateCompanyRequest {
            code = code == null ? null : code.trim();
            name = name == null ? null : name.trim();
            adminName = adminName == null ? null : adminName.trim();
            adminEmail = adminEmail == null ? null : adminEmail.trim();
            adminUsername = blankToNull(adminUsername);
        }
    }

    /** 给公司新建一个超级管理员，规则和建公司时的第一个一样。 */
    record NewSuperadminRequest(
        @NotBlank @Size(max = 80) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String displayName,
        @NotBlank @Email @Size(max = 254) String email,
        @Pattern(regexp = "[a-z0-9]{2,20}") String username,
        @Pattern(regexp = "zh-CN|en") String locale) {

        NewSuperadminRequest {
            displayName = displayName == null ? null : displayName.trim();
            email = email == null ? null : email.trim();
            username = blankToNull(username);
        }
    }

    /** 新建的超级管理员：username 是完整的登录名（tak@acme）；mailSent 为假表示登录信息邮件没发出去，稍后重发。 */
    record NewSuperadmin(UUID userId, String username, boolean mailSent) {
    }

    /** 建公司的结果。 */
    record CreatedCompany(Company company, NewSuperadmin admin) {
    }

    /** 选人列表的一行：只给选人要用的。username 是完整的登录名，老账号还没有时为空。 */
    record EmployeeChoice(UUID id, String displayName, String username) {
    }

    /** 改超级管理员的邮箱：先去掉前后空格、转小写。 */
    record EmailRequest(@NotBlank @Email @Size(max = 254) String email) {

        EmailRequest {
            email = email == null ? null : email.trim();
        }
    }

    /** 用户名去掉前后空格、转小写；空的当作没填（按真名建议）。 */
    private static String blankToNull(String username) {
        if (username == null || username.isBlank()) {
            return null;
        }
        return AdminDtos.normalizeUsername(username);
    }
}
