package app.chat.identity.internal;

import app.chat.shared.security.CurrentUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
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
 * 管理后台的「部门」页（ADR-0026）。和 /api/admin 下别的接口一样，只有公司管理员能用（AdminGate 先挡，别人 404），
 * 只看、只改自己公司的部门：别家公司的、写错格式的 id 都是 404 department_not_found。
 */
@RestController
class DepartmentController {

    /** 中文名、英文名，各自去掉前后空格，空的当没填；至少要有一个（400 department_name_required）。 */
    record DepartmentRequest(
        @Size(max = 64) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String nameZh,
        @Size(max = 64) @Pattern(regexp = Dtos.NO_CONTROL_CHARS) String nameEn) {

        DepartmentRequest {
            nameZh = Dtos.strip(nameZh);
            nameEn = Dtos.strip(nameEn);
        }
    }

    private final DepartmentService departments;

    DepartmentController(DepartmentService departments) {
        this.departments = departments;
    }

    @GetMapping("/api/admin/departments")
    List<DepartmentRepository.Row> list(@AuthenticationPrincipal CurrentUser user) {
        return departments.list(user.id());
    }

    @PostMapping("/api/admin/departments")
    @ResponseStatus(HttpStatus.CREATED)
    DepartmentRepository.Row create(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody DepartmentRequest body) {
        return departments.create(user.id(), body.nameZh(), body.nameEn());
    }

    @PutMapping("/api/admin/departments/{id}")
    DepartmentRepository.Row update(@AuthenticationPrincipal CurrentUser user, @PathVariable String id,
                                    @Valid @RequestBody DepartmentRequest body) {
        return departments.update(user.id(), departmentId(id), body.nameZh(), body.nameEn());
    }

    @DeleteMapping("/api/admin/departments/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        departments.delete(user.id(), departmentId(id));
    }

    private static UUID departmentId(String id) {
        try {
            return UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            throw DepartmentService.notFound();
        }
    }
}
