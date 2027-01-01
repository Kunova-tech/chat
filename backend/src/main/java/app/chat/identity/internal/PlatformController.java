package app.chat.identity.internal;

import app.chat.identity.internal.AdminDtos.MailResult;
import app.chat.identity.internal.PlatformDtos.AddAdminRequest;
import app.chat.identity.internal.PlatformDtos.AiosDirectory;
import app.chat.identity.internal.PlatformDtos.Company;
import app.chat.identity.internal.PlatformDtos.CompanyAdmin;
import app.chat.identity.internal.PlatformDtos.ConnectRequest;
import app.chat.identity.internal.PlatformDtos.CreateCompanyRequest;
import app.chat.identity.internal.PlatformDtos.CreatedCompany;
import app.chat.identity.internal.PlatformDtos.NewAdmin;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * 「公司」页 /platform 用的接口（ADR-0025）。只有超级管理员能用，别人一律 404 not_found（PlatformGate 先挡，在检查请求体之前）。
 * 没有这家公司（或 id 写错格式）：404 company_not_found。
 */
@RestController
class PlatformController {

    private final PlatformService platform;

    PlatformController(PlatformService platform) {
        this.platform = platform;
    }

    @GetMapping("/api/platform/companies")
    List<Company> companies(@AuthenticationPrincipal CurrentUser user) {
        return platform.companies(user.id());
    }

    /** AIOS 的所有商户和它们的集团、公司（ADR-0042）。拿不到也是 200，problem 写原因。 */
    @GetMapping("/api/platform/aios")
    AiosDirectory aios(@AuthenticationPrincipal CurrentUser user) {
        return platform.aiosDirectory(user.id());
    }

    /** 给还没连 AIOS 的公司连上一个集团或公司。 */
    @PutMapping("/api/platform/companies/{id}/aios")
    Company connectAios(@AuthenticationPrincipal CurrentUser user, @PathVariable String id, @Valid @RequestBody ConnectRequest body) {
        return platform.connectAios(user.id(), companyId(id), body.entityId());
    }

    @DeleteMapping("/api/platform/companies/{id}/aios")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void disconnectAios(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        platform.disconnectAios(user.id(), companyId(id));
    }

    /** AIOS 那边出了问题（商户停用了），公司先留着。 */
    @PostMapping("/api/platform/companies/{id}/aios/keep")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void keep(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        platform.keepCompany(user.id(), companyId(id));
    }

    /** 开公司，同时建它的第一个管理员（邮件发临时密码）。 */
    @PostMapping("/api/platform/companies")
    @ResponseStatus(HttpStatus.CREATED)
    CreatedCompany create(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody CreateCompanyRequest body) {
        return platform.createCompany(user.id(), body);
    }

    @PostMapping("/api/platform/companies/{id}/disable")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void disable(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        platform.disableCompany(user.id(), companyId(id));
    }

    @PostMapping("/api/platform/companies/{id}/enable")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void enable(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        platform.enableCompany(user.id(), companyId(id));
    }

    /** 永久删除（要先停用），不能撤销 */
    @DeleteMapping("/api/platform/companies/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        platform.deleteCompany(user.id(), companyId(id));
    }

    @GetMapping("/api/platform/companies/{id}/admins")
    List<CompanyAdmin> admins(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        return platform.admins(user.id(), companyId(id));
    }

    @PostMapping("/api/platform/companies/{id}/admins")
    @ResponseStatus(HttpStatus.CREATED)
    NewAdmin addAdmin(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                      @Valid @RequestBody AddAdminRequest body) {
        return platform.addAdmin(user.id(), companyId(id), body);
    }

    /** 取消这家公司的一个管理员（变回普通员工，账号留着）。 */
    @DeleteMapping("/api/platform/companies/{id}/admins/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void removeAdmin(@AuthenticationPrincipal CurrentUser user, @PathVariable String id, @PathVariable String userId) {
        platform.removeAdmin(user.id(), companyId(id), uuid(userId, PlatformService::adminNotFound));
    }

    /** 还没换过自己密码的管理员：重发临时密码。 */
    @PostMapping("/api/platform/companies/{id}/admins/{userId}/send-temp-password")
    MailResult sendTempPassword(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                                @PathVariable String userId) {
        return platform.sendTempPassword(user.id(), companyId(id), uuid(userId, PlatformService::adminNotFound));
    }

    /** 把自己公司的一个员工设为超级管理员（已经是就什么都不做）。 */
    @PutMapping("/api/platform/super-admins/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void grantPlatformAdmin(@AuthenticationPrincipal CurrentUser user, @PathVariable String userId) {
        platform.setPlatformAdmin(user.id(), uuid(userId, AdminService::employeeNotFound), true);
    }

    /** 取消超级管理员（不能取消自己）。 */
    @DeleteMapping("/api/platform/super-admins/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void revokePlatformAdmin(@AuthenticationPrincipal CurrentUser user, @PathVariable String userId) {
        platform.setPlatformAdmin(user.id(), uuid(userId, AdminService::employeeNotFound), false);
    }

    private static UUID companyId(String id) {
        return uuid(id, PlatformService::companyNotFound);
    }

    /** 写错格式的 id 和不存在的一样是 404。 */
    private static UUID uuid(String id, Supplier<ApiException> notFound) {
        try {
            return UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            throw notFound.get();
        }
    }
}
