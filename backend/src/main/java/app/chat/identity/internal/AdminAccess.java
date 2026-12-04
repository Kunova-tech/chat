package app.chat.identity.internal;

import app.chat.shared.web.ApiException;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * 管理后台（/api/admin/**）的门卫：只有能用的公司超级管理员能进，而且只管自己公司。
 * 平台后台（/api/platform/**）只有平台管理员能进。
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

    /** 是能用的超级管理员（公司也没停用）就返回他的公司 id，不然 404 not_found。 */
    UUID requireSuperadmin(UUID userId) {
        return users.findById(userId)
            .filter(user -> user.status() == AccountStatus.active && user.superadmin())
            .filter(user -> companies.findById(user.companyId()).map(c -> c.disabledAt() == null).orElse(false))
            .map(UserRow::companyId)
            .orElseThrow(AdminAccess::notFound);
    }

    /**
     * 平台后台（/api/platform/**）的门卫：账号能用、是平台管理员、所在的公司也没停用，不然 404 not_found。
     * 平台管理员看不到任何公司的聊天内容，这里只放行平台后台的接口。
     */
    void requirePlatformAdmin(UUID userId) {
        users.findById(userId)
            .filter(user -> user.status() == AccountStatus.active && user.platformAdmin())
            .filter(user -> companies.findById(user.companyId()).map(c -> c.disabledAt() == null).orElse(false))
            .orElseThrow(AdminAccess::notFound);
    }

    static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "not_found", "Not found");
    }
}
