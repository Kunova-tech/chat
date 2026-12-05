package app.chat.identity.internal;

import app.chat.shared.web.ApiException;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * 管理后台（/api/admin/**）的门卫：只有 kunzz 里能用的管理员（superadmin，只有这一种）能进，只管 kunzz。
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

    /** 是 kunzz 里能用的管理员（公司也没停用）就返回公司 id，不然 404 not_found。 */
    UUID requireSuperadmin(UUID userId) {
        return users.findById(userId)
            .filter(user -> user.status() == AccountStatus.active && user.superadmin())
            .filter(user -> companies.findById(user.companyId())
                .map(c -> CompanyRepository.KUNZZ.equals(c.code()) && c.disabledAt() == null).orElse(false))
            .map(UserRow::companyId)
            .orElseThrow(AdminAccess::notFound);
    }

    static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "not_found", "Not found");
    }
}
