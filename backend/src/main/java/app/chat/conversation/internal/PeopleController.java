package app.chat.conversation.internal;

import app.chat.identity.Department;
import app.chat.identity.UserDirectory;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 按 id 查人（前端显示聊天成员的名字和头像用）：GET /api/users?ids=a,b,c。
 * 能查到的：自己公司的在职同事，或者和我同在某个会话里的同公司的人（包括已经停用的，这样聊天记录里还有名字）。
 * 别的公司的人一律查不到（ADR-0025）。
 * 别的 id（不存在、看不到的）直接不返回，不报错，也不透露存不存在。
 * 放在 conversation 模块：要看「是不是同在一个会话」，而 conversation 已经依赖 identity，放 identity 会成环。
 * 按关键字找人（query）在 identity 的 DirectoryController。
 */
@RestController
class PeopleController {

    static final int MAX_IDS = 100;

    /**
     * 资料卡上的主部门、电话没填时为 null；停用的人不给电话（部门照旧给）。
     * departments 是他在的所有部门，主部门在第一个。
     */
    record Person(UUID id, String displayName, String email, String avatarUrl, boolean active, Department department,
                  List<Department> departments, String phone, String coverUrl) {
    }

    private final UserDirectory directory;
    private final ConversationRepository conversations;

    PeopleController(UserDirectory directory, ConversationRepository conversations) {
        this.directory = directory;
        this.conversations = conversations;
    }

    @GetMapping(value = "/api/users", params = "ids")
    List<Person> byIds(@AuthenticationPrincipal CurrentUser user, @RequestParam String ids,
                       @RequestParam(required = false) String query) {
        if (query != null) {
            throw ApiException.invalidField("ids", "invalid", "Use either ids or query, not both");
        }
        var wanted = new LinkedHashSet<UUID>();
        for (var part : ids.split(",")) {
            var text = part.strip();
            if (text.isEmpty()) {
                continue;
            }
            try {
                wanted.add(UUID.fromString(text));
            } catch (IllegalArgumentException e) {
                // 格式不对的 id 和不存在的一样：不返回
            }
        }
        if (wanted.size() > MAX_IDS) {
            throw ApiException.invalidField("ids", "too_many", "At most " + MAX_IDS + " ids");
        }
        var active = directory.colleaguesAmong(user.id(), wanted);
        var visible = new HashSet<UUID>(active);
        visible.add(user.id());
        var rest = wanted.stream().filter(id -> !visible.contains(id)).toList();
        visible.addAll(conversations.sharingAConversationWith(user.id(), rest));
        Set<UUID> shown = wanted.stream().filter(visible::contains).collect(java.util.stream.Collectors.toSet());
        // 以前留下的跨公司会话里的人也不给（同在会话里的人只认同公司的）
        var myCompany = directory.find(user.id()).map(found -> found.companyId()).orElse(null);
        return directory.findAll(shown).values().stream()
            .filter(found -> found.companyId().equals(myCompany))
            .map(found -> {
                var isActive = active.contains(found.id());
                return new Person(found.id(), found.displayName(), found.email(), found.avatarUrl(), isActive,
                    found.department(), found.departments(), isActive ? found.phone() : null, found.coverUrl());
            })
            .sorted(Comparator.comparing(Person::displayName))
            .toList();
    }
}
