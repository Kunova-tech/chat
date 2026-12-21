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
 * 每个部门可以有一个图标（表情）和一个负责人；负责人必须是部门里的人（400 head_not_member），换走了就不再是负责人。
 */
@Service
class DepartmentService {

    private static final Pattern CHINESE = Pattern.compile("[\\u4e00-\\u9fa5]");

    private final AdminAccess access;
    private final DepartmentRepository departments;
    private final UserRepository users;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    DepartmentService(AdminAccess access, DepartmentRepository departments, UserRepository users,
                      ApplicationEventPublisher events, TransactionTemplate tx) {
        this.access = access;
        this.departments = departments;
        this.users = users;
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
        var en = Dtos.emptyToNull(nameEn);
        var mark = Dtos.emptyToNull(icon);
        requireName(zh, en);
        List<UUID> members;
        try {
            members = tx.execute(status -> {
                var before = departments.find(companyId, id).orElseThrow(DepartmentService::notFound);
                departments.update(id, zh, en, mark);
                // 只换了图标：资料卡上没有图标，不用推
                var renamed = !Objects.equals(before.nameZh(), zh) || !Objects.equals(before.nameEn(), en);
                return renamed ? departments.memberIds(id) : List.<UUID>of();
            });
        } catch (DuplicateKeyException e) {
            throw nameTaken();
        }
        // 部门名变了：部门里每个人的资料卡、自己的「个人资料」都跟着变
        for (var memberId : members) {
            users.findById(memberId).ifPresent(u -> events.publishEvent(new ProfileChanged(u.id(), u.displayName(),
                u.locale(), u.theme(), false, AvatarService.url(u.id(), u.avatarKey()), false, true)));
        }
        return row(companyId, id);
    }

    /** 指定负责人（headId 为 null 是不要负责人）：必须是这个部门里的人，不然 400 head_not_member。 */
    DepartmentRepository.Row setHead(UUID actorId, UUID id, UUID headId) {
        var companyId = access.requireSuperadmin(actorId);
        tx.executeWithoutResult(status -> {
            departments.find(companyId, id).orElseThrow(DepartmentService::notFound);
            if (headId != null && !departments.memberIds(id).contains(headId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "head_not_member", "The head must be in this department");
            }
            departments.setHead(id, headId);
        });
        return row(companyId, id);
    }

    /** 有人换了部门（在调用方的事务里）：他原来当负责人的部门不再有负责人。 */
    void movedOut(UUID userId, UUID newDepartmentId) {
        departments.dropHead(userId, newDepartmentId);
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
            departments.find(companyId, id).orElseThrow(DepartmentService::notFound);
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
     * 本公司有这个中文名或英文名的部门就用它，没有就新建。
     */
    UUID resolve(UUID companyId, String name) {
        var text = Dtos.emptyToNull(name);
        if (text == null) {
            return null;
        }
        return departments.findByName(companyId, text)
            .map(app.chat.identity.Department::id)
            .orElseGet(() -> CHINESE.matcher(text).find()
                ? departments.insert(companyId, text, null)
                : departments.insert(companyId, null, text));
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
