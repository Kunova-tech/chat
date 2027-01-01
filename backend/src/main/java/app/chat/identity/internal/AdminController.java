package app.chat.identity.internal;

import app.chat.identity.internal.AdminDtos.AddEmployeeRequest;
import app.chat.identity.internal.AdminDtos.ChangeEmailRequest;
import app.chat.identity.internal.AdminDtos.Employee;
import app.chat.identity.internal.AdminDtos.EmployeeMail;
import app.chat.identity.internal.AdminDtos.MailResult;
import app.chat.identity.internal.AdminDtos.ProfileRequest;
import app.chat.identity.internal.AdminDtos.RenameRequest;
import app.chat.identity.internal.AdminDtos.SuperadminRequest;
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
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * 公司管理后台 /admin 的「员工」标签用的接口。只有公司管理员能用，别人一律 404 not_found（AdminGate 先挡）；
 * 只看自己公司（现在只有 kunzz）：不存在的（或别家公司的、等审核、被拒的）员工 id 是 404 employee_not_found。
 * 新人不能自己申请，都由管理员在这里添加（ADR-0024）。
 */
@RestController
class AdminController {

    private final AdminService admin;
    private final AvatarService avatars;

    AdminController(AdminService admin, AvatarService avatars) {
        this.admin = admin;
        this.avatars = avatars;
    }

    @GetMapping("/api/admin/employees")
    List<Employee> employees(@AuthenticationPrincipal CurrentUser user) {
        return admin.employees(user.id());
    }

    /** 添加员工：马上能用，邮件发临时密码，第一次登录要换成自己的密码。 */
    @PostMapping("/api/admin/employees")
    @ResponseStatus(HttpStatus.CREATED)
    EmployeeMail addEmployee(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody AddEmployeeRequest body) {
        return admin.addEmployee(user.id(), body.displayName(), body.email(), body.locale(), body.phone(),
            body.department());
    }

    /** 改员工的登录邮箱（管理员自己的也行）。 */
    @PutMapping("/api/admin/employees/{id}/email")
    EmployeeMail changeEmail(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                             @Valid @RequestBody ChangeEmailRequest body) {
        return admin.changeEmail(user.id(), employeeId(id), body.email());
    }

    @PatchMapping("/api/admin/employees/{id}")
    Employee rename(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                    @Valid @RequestBody RenameRequest body) {
        return admin.rename(user.id(), employeeId(id), body.displayName());
    }

    /** 改资料卡上的部门、电话（两项一起交，空的是清空）。 */
    @PutMapping("/api/admin/employees/{id}/profile")
    Employee editProfile(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                         @Valid @RequestBody ProfileRequest body) {
        return admin.editProfile(user.id(), employeeId(id), body.departmentIds(), body.department(), body.phone());
    }

    /** 还没换过自己密码的重发临时密码，换过的发重设密码链接（不清密码、不踢下线）。 */
    @PostMapping("/api/admin/employees/{id}/send-password-link")
    MailResult sendPasswordLink(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        return admin.sendPasswordLink(user.id(), employeeId(id));
    }

    @PostMapping("/api/admin/employees/{id}/disable")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void disable(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        admin.disable(user.id(), employeeId(id));
    }

    /** 员工详情右栏的「最近动态」 */
    @GetMapping("/api/admin/employees/{id}/activity")
    List<AdminActions.Entry> activity(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        return admin.activity(user.id(), employeeId(id));
    }

    /** 退出他所有设备，账号照常能用 */
    @PostMapping("/api/admin/employees/{id}/sign-out")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void signOut(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        admin.signOutEverywhere(user.id(), employeeId(id));
    }

    @PostMapping("/api/admin/employees/{id}/enable")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void enable(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        admin.enable(user.id(), employeeId(id));
    }

    @PutMapping("/api/admin/employees/{id}/superadmin")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void setSuperadmin(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                       @Valid @RequestBody SuperadminRequest body) {
        admin.setSuperadmin(user.id(), employeeId(id), body.superadmin());
    }

    /** 删除员工，不能撤销（AdminService.delete）。 */
    @DeleteMapping("/api/admin/employees/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        admin.delete(user.id(), employeeId(id));
    }

    /** 删掉员工不合适的头像照片，员工退回名字缩写；记进操作记录 delete_avatar。 */
    @DeleteMapping("/api/admin/employees/{id}/avatar")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteAvatar(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        avatars.removeByAdmin(user.id(), employeeId(id));
    }

    /** 写错格式的 id 和不存在的一样是 404（不是管理员的人在 AdminGate 就已经是 not_found 了）。 */
    static UUID employeeId(String id) {
        try {
            return UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            throw AdminService.employeeNotFound();
        }
    }
}
