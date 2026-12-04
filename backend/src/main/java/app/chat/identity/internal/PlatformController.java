package app.chat.identity.internal;

import app.chat.identity.internal.AdminDtos.Employee;
import app.chat.identity.internal.AdminDtos.MailResult;
import app.chat.identity.internal.PlatformDtos.Company;
import app.chat.identity.internal.PlatformDtos.CreateCompanyRequest;
import app.chat.identity.internal.PlatformDtos.CreatedCompany;
import app.chat.identity.internal.PlatformDtos.EmailRequest;
import app.chat.identity.internal.PlatformDtos.EmployeeChoice;
import app.chat.identity.internal.PlatformDtos.NewSuperadmin;
import app.chat.identity.internal.PlatformDtos.NewSuperadminRequest;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * 平台后台 /platform 用的接口。只有平台管理员能用，别人一律 404 not_found（AdminGate 先挡，在检查请求体之前）。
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

    @GetMapping("/api/platform/companies/{id}/superadmins")
    List<Employee> superadmins(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        return platform.superadmins(user.id(), companyId(id));
    }

    @GetMapping("/api/platform/companies/{id}/employees")
    List<EmployeeChoice> employees(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                                   @RequestParam(defaultValue = "") String q) {
        return platform.employees(user.id(), companyId(id), q);
    }

    @PostMapping("/api/platform/companies/{id}/superadmins")
    @ResponseStatus(HttpStatus.CREATED)
    NewSuperadmin addSuperadmin(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                                @Valid @RequestBody NewSuperadminRequest body) {
        return platform.addSuperadmin(user.id(), companyId(id), body);
    }

    @PutMapping("/api/platform/companies/{id}/superadmins/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void promote(@AuthenticationPrincipal CurrentUser user, @PathVariable String id, @PathVariable String userId) {
        platform.promote(user.id(), companyId(id), uuid(userId, AdminService::employeeNotFound));
    }

    @PatchMapping("/api/platform/companies/{id}/superadmins/{userId}")
    Employee changeEmail(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                         @PathVariable String userId, @Valid @RequestBody EmailRequest body) {
        return platform.changeEmail(user.id(), companyId(id), uuid(userId, PlatformService::superadminNotFound),
            body.email());
    }

    @PostMapping("/api/platform/companies/{id}/superadmins/{userId}/resend-password")
    MailResult resendPassword(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                              @PathVariable String userId) {
        return platform.resendPassword(user.id(), companyId(id), uuid(userId, PlatformService::superadminNotFound));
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
