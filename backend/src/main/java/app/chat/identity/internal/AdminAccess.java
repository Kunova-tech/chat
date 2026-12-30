package app.chat.identity.internal;

import app.chat.shared.web.ApiException;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * 后台的门卫：
 * - 管理后台（/api/admin/**）：公司里能用的管理员（company_role = superadmin）能进，只管自己公司。
 * - 「公司」页（/api/platform/**）：超级管理员（platform_admin）能进，只管公司和各家公司的管理员（ADR-0025）。
 * 别人一律 404 not_found，不让人知道有这些接口（ADR-0010）。
 */
@Component
class AdminAccess {

    private final UserRepository users;
    private final CompanyRepository companies;

    AdminAccess(UserRepository users, CompanyRepository companies) {
        this.users = users;
        this.companies = companies;
    }

    /** 是能用的公司管理员（公司也没停用）就返回他的公司 id，不然 404 not_found。 */
    UUID requireSuperadmin(UUID userId) {
        return users.findById(userId)
            .filter(user -> user.status() == AccountStatus.active && user.superadmin())
            .filter(this::companyEnabled)
            .map(UserRow::companyId)
            .orElseThrow(AdminAccess::notFound);
    }

    /** 是能用的超级管理员（他的公司也没停用）就返回这一行，不然 404 not_found。 */
    UserRow requirePlatformAdmin(UUID userId) {
        return users.findById(userId)
            .filter(user -> user.status() == AccountStatus.active && user.platformAdmin())
            .filter(this::companyEnabled)
            .orElseThrow(AdminAccess::notFound);
    }

    /** 是不是能用的超级管理员：只用来决定给不给看按钮，真的要做时还是用 requirePlatformAdmin。 */
    boolean isPlatformAdmin(UUID userId) {
        return users.findById(userId)
            .filter(user -> user.status() == AccountStatus.active && user.platformAdmin())
            .filter(this::companyEnabled)
            .isPresent();
    }

    private boolean companyEnabled(UserRow user) {
        return companies.findById(user.companyId()).map(c -> c.disabledAt() == null).orElse(false);
    }

    static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "not_found", "Not found");
    }
}
