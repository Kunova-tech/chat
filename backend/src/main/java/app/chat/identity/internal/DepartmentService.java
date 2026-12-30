package app.chat.identity.internal;

import app.chat.identity.UserEvents.ProfileChanged;
import app.chat.shared.web.ApiException;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 部门（ADR-0026）：公司管理员在管理后台「部门」页维护本公司的部门，中文名、英文名至少填一个。
 * 添加员工、改资料时交的是部门的名字（中文名或英文名都行）：有这个名字的部门就用它，没有就新建一个
 * （名字里有中文字的当中文名，否则当英文名），另一种语言的名字以后在「部门」页补。
 * 改名以后部门里的人的资料马上推给同事（和改资料卡一样）。还有人的部门不能删：409 department_in_use。
 * 每个部门可以有一个图标（表情）。
 *
 * <p>部门跟着 AIOS 的公司（ADR-0042，AiosLinks）：新部门在 AIOS 建（这里新建 409 departments_follow_aios，
 * 填员工资料时写没有的名字 404）；对上 AIOS 的部门英文名那一格是 AIOS 的名字，这里改不了，也不能删
 * （409 department_from_aios）。中文名、图标照常改，只在 chat 有的部门和以前一样。
 */
@Service
class DepartmentService {

    private static final Pattern CHINESE = Pattern.compile("[\\u4e00-\\u9fa5]");

    private final AdminAccess access;
    private final DepartmentRepository departments;
    private final UserRepository users;
    private final AiosLinkRepository aios;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    DepartmentService(AdminAccess access, DepartmentRepository departments, UserRepository users,
                      AiosLinkRepository aios, ApplicationEventPublisher events, TransactionTemplate tx) {
        this.access = access;
        this.departments = departments;
        this.users = users;
        this.aios = aios;
        this.events = events;
        this.tx = tx;
    }

    List<DepartmentRepository.Row> list(UUID actorId) {
        return departments.list(access.requireSuperadmin(actorId));
    }

    DepartmentRepository.Row create(UUID actorId, String nameZh, String nameEn, String icon) {
        var companyId = access.requireSuperadmin(actorId);
        var zh = Dtos.emptyToNull(nameZh);
        var en = Dtos.emptyToNull(nameEn);
        var mark = Dtos.emptyToNull(icon);
        requireName(zh, en);
        if (aios.linked(companyId)) {
            throw new ApiException(HttpStatus.CONFLICT, "departments_follow_aios", "New departments are added in AIOS");
        }
        try {
            var id = tx.execute(status -> {
                var created = departments.insert(companyId, zh, en);
                if (mark != null) {
                    departments.update(created, zh, en, mark);
                }
                return created;
            });
            return row(companyId, id);
        } catch (DuplicateKeyException e) {
            throw nameTaken();
        }
    }

    DepartmentRepository.Row update(UUID actorId, UUID id, String nameZh, String nameEn, String icon) {
        var companyId = access.requireSuperadmin(actorId);
        var zh = Dtos.emptyToNull(nameZh);
        var typedEn = Dtos.emptyToNull(nameEn);
        var mark = Dtos.emptyToNull(icon);
        List<UUID> members;
        try {
            members = tx.execute(status -> {
                var before = row(companyId, id);
                // 对上 AIOS 的：英文名那一格是 AIOS 的名字，交上来什么都不改它
                var en = before.aiosId() == null ? typedEn : before.nameEn();
                requireName(zh, en);
                departments.update(id, zh, en, mark);
                // 只换了图标：资料卡上没有图标，不用推
                var renamed = !Objects.equals(before.nameZh(), zh) || !Objects.equals(before.nameEn(), en);
                return renamed ? departments.memberIds(id) : List.<UUID>of();
            });
        } catch (DuplicateKeyException e) {
            throw nameTaken();
        }
        // 部门名变了：部门里每个人的资料卡、自己的「个人资料」都跟着变
        announceRename(members);
        return row(companyId, id);
    }

    /** 事务提交以后：把这些人的新部门名推给他们自己和同事。 */
    void announceRename(List<UUID> members) {
        for (var memberId : members) {
            users.findById(memberId).ifPresent(u -> events.publishEvent(new ProfileChanged(u.id(), u.displayName(),
                u.locale(), u.theme(), u.wallpaper(), WallpaperService.url(u.wallpaperKey()), false, AvatarService.url(u.id(), u.avatarKey()), false, true)));
        }
    }

    /** 本公司的这个部门（在调用方的事务里），没有就 404。 */
    void require(UUID companyId, UUID id) {
        departments.find(companyId, id).orElseThrow(DepartmentService::notFound);
    }

    /** 永久删除公司时用（在删公司的事务里，账号已经删掉）：不查权限，调用方已经查过。 */
    void deleteAllOf(UUID companyId) {
        departments.deleteAllOf(companyId);
    }

    void delete(UUID actorId, UUID id) {
        var companyId = access.requireSuperadmin(actorId);
        tx.executeWithoutResult(status -> {
            var row = row(companyId, id);
            if (row.aiosId() != null && !row.aiosGone()) {
                throw new ApiException(HttpStatus.CONFLICT, "department_from_aios", "This department is managed in AIOS");
            }
            if (!departments.memberIds(id).isEmpty()) {
                throw new ApiException(HttpStatus.CONFLICT, "department_in_use",
                    "Move the people in this department first");
            }
            departments.detachDeletedUsers(id);
            departments.delete(id);
        });
    }

    /**
     * 在调用方的事务里把交上来的部门名换成部门 id：空的是 null（不在任何部门）；
     * 本公司有这个中文名或英文名的部门就用它，没有就新建（部门跟着 AIOS 的公司不新建，404）。
     */
    UUID resolve(UUID companyId, String name) {
        var text = Dtos.emptyToNull(name);
        if (text == null) {
            return null;
        }
        var found = departments.findByName(companyId, text);
        if (found.isPresent()) {
            return found.get().id();
        }
        if (aios.linked(companyId)) {
            throw notFound();
        }
        return CHINESE.matcher(text).find()
            ? departments.insert(companyId, text, null)
            : departments.insert(companyId, null, text);
    }

    DepartmentRepository.Row row(UUID companyId, UUID id) {
        return departments.list(companyId).stream().filter(r -> r.id().equals(id)).findFirst()
            .orElseThrow(DepartmentService::notFound);
    }

    private static void requireName(String zh, String en) {
        if (zh == null && en == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "department_name_required", "Give a Chinese or English name");
        }
    }

    static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "department_not_found", "No such department in this company");
    }

    private static ApiException nameTaken() {
        return new ApiException(HttpStatus.CONFLICT, "department_name_taken", "Another department already has this name");
    }
}
