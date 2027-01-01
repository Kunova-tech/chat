package app.chat.identity.internal;

import app.chat.identity.Department;
import app.chat.identity.UserDirectory;
import app.chat.shared.security.CurrentUser;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 找同事：开私聊、拉小群的时候按名字或邮箱搜。只给自己公司的在职账号，不含自己（别的公司的人搜不到，ADR-0025）。 */
@RestController
class DirectoryController {

    static final int DEFAULT_LIMIT = 20;
    static final int MAX_LIMIT = 50;

    /** active 总是 true（这里只给在职的），和按 id 查人（conversation 模块的 PeopleController）的结果同一种样子 */
    record Colleague(UUID id, String displayName, String email, String avatarUrl, boolean active, Department department,
                     List<Department> departments, String phone) {
    }

    private final UserDirectory directory;

    DirectoryController(UserDirectory directory) {
        this.directory = directory;
    }

    // 带 ids 的请求由 PeopleController 处理（按 id 查人）
    @GetMapping(value = "/api/users", params = "!ids")
    List<Colleague> search(@AuthenticationPrincipal CurrentUser user,
                           @RequestParam(required = false, defaultValue = "") String query,
                           @RequestParam(required = false) Integer limit) {
        int size = limit == null ? DEFAULT_LIMIT : Math.clamp(limit, 1, MAX_LIMIT);
        // 多查一个：结果里可能有自己，滤掉以后还要凑够 size 个
        return directory.searchColleagues(user.id(), query.strip(), size + 1).stream()
            .filter(found -> !found.id().equals(user.id()))
            .limit(size)
            .map(found -> new Colleague(found.id(), found.displayName(), found.email(), found.avatarUrl(), true,
                found.department(), found.departments(), found.phone()))
            .toList();
    }
}
