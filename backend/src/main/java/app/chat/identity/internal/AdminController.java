package app.chat.identity.internal;

import app.chat.identity.internal.AdminDtos.Application;
import app.chat.identity.internal.AdminDtos.ApproveRequest;
import app.chat.identity.internal.AdminDtos.Approved;
import app.chat.identity.internal.AdminDtos.EditApplicationRequest;
import app.chat.identity.internal.AdminDtos.Employee;
import app.chat.identity.internal.AdminDtos.MailResult;
import app.chat.identity.internal.AdminDtos.RenameRequest;
import app.chat.identity.internal.AdminDtos.SuperadminRequest;
import app.chat.identity.internal.AdminDtos.UsernameAssigned;
import app.chat.identity.internal.AdminDtos.UsernameCheck;
import app.chat.identity.internal.AdminDtos.UsernameRequest;
import app.chat.shared.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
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
 * 公司管理后台 /admin 的「申请」和「员工」标签用的接口。只有公司超级管理员能用，别人一律 404 not_found（AdminGate 先挡）；
 * 只看自己公司：别家公司的申请 id 是 404 application_not_found，别家公司的（或等审核、被拒的）员工 id 是 404 employee_not_found。
 */
@RestController
class AdminController {

    private final AdminService admin;
    private final AvatarService avatars;

    AdminController(AdminService admin, AvatarService avatars) {
        this.admin = admin;
        this.avatars = avatars;
    }

    @GetMapping("/api/admin/applications")
    List<Application> applications(@AuthenticationPrincipal CurrentUser user) {
        return admin.applications(user.id());
    }

    @PatchMapping("/api/admin/applications/{id}")
    Application edit(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                     @Valid @RequestBody EditApplicationRequest body) {
        return admin.edit(user.id(), applicationId(id), body.displayName(), body.email());
    }

    @GetMapping("/api/admin/usernames/check")
    UsernameCheck checkUsername(@AuthenticationPrincipal CurrentUser user,
                                @RequestParam(defaultValue = "") String username) {
        return admin.checkUsername(user.id(), username);
    }

    @PostMapping("/api/admin/applications/{id}/approve")
    Approved approve(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                     @Valid @RequestBody ApproveRequest body) {
        return admin.approve(user.id(), applicationId(id), body.username());
    }

    @PostMapping("/api/admin/applications/{id}/reject")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void reject(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        admin.reject(user.id(), applicationId(id));
    }

    @GetMapping("/api/admin/employees")
    List<Employee> employees(@AuthenticationPrincipal CurrentUser user) {
        return admin.employees(user.id());
    }

    @PatchMapping("/api/admin/employees/{id}")
    Employee rename(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                    @Valid @RequestBody RenameRequest body) {
        return admin.rename(user.id(), employeeId(id), body.displayName());
    }

    @PostMapping("/api/admin/employees/{id}/resend-password")
    MailResult resendPassword(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        return admin.resendPassword(user.id(), employeeId(id));
    }

    @PostMapping("/api/admin/employees/{id}/disable")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void disable(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        admin.disable(user.id(), employeeId(id));
    }

    @PostMapping("/api/admin/employees/{id}/enable")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void enable(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        admin.enable(user.id(), employeeId(id));
    }

    @PutMapping("/api/admin/employees/{id}/username")
    UsernameAssigned assignUsername(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                                    @Valid @RequestBody UsernameRequest body) {
        return admin.assignUsername(user.id(), employeeId(id), body.username());
    }

    @PutMapping("/api/admin/employees/{id}/superadmin")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void setSuperadmin(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                       @Valid @RequestBody SuperadminRequest body) {
        admin.setSuperadmin(user.id(), employeeId(id), body.superadmin());
    }

    /** 删掉员工不合适的头像照片，员工退回名字缩写；记进操作记录 delete_avatar。 */
    @DeleteMapping("/api/admin/employees/{id}/avatar")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteAvatar(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        avatars.removeByAdmin(user.id(), employeeId(id));
    }

    /** 写错格式的 id 和不存在的一样是 404（不是超级管理员的人在 AdminGate 就已经是 not_found 了）。 */
    private static UUID applicationId(String id) {
        try {
            return UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            throw AdminService.applicationNotFound();
        }
    }

    private static UUID employeeId(String id) {
        try {
            return UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            throw AdminService.employeeNotFound();
        }
    }
}
