package app.chat.identity.internal;

import app.chat.identity.internal.AiosClient.Entity;
import app.chat.identity.internal.AiosProblem.AiosUnavailable;
import app.chat.shared.web.ApiException;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 部门跟着 AIOS（ADR-0042）：有哪些部门、部门叫什么由 AIOS 的组织架构页定，每分钟去拿一次名单（AiosSyncJob）。
 * AIOS 的名字放在英文名那一格；中文名、图标、部门频道、谁在哪个部门还是在 chat 管。员工完全不跟。
 *
 * <p>对照：超级管理员先把 chat 的部门和 AIOS 的一一对上，按「开始」才生效。以后
 * <ul>
 * <li>AIOS 改名，对上的部门跟着改；AIOS 新建的，chat 有同名的（只在 chat 的，或者 AIOS 删了又重建的）就对上它，没有就新建</li>
 * <li>AIOS 删了或停用了：里面没人就删掉，有人就先留着、标上 aios_gone_at，人移走以后再删</li>
 * <li>没对上的部门是「只在 chat」，不动</li>
 * </ul>
 * 拿不到名单、名单不完整或者一个部门都没有时什么都不改，继续用上一次的。
 */
@Service
class AiosLinks {

    private static final Logger log = LoggerFactory.getLogger(AiosLinks.class);

    /** problem 是现在拿不到名单的原因（错误码 aios_ 后面那段），拿得到是 null。 */
    record LinkView(String entityId, String entityName, Instant lastOkAt, String problem) {
    }

    /** canManage：是超级管理员，而且这台服务器填了 AIOS（或者已经连着，要能停）。page 是 AIOS 的组织架构页。 */
    record State(boolean canManage, String page, LinkView link) {
    }

    private record Changes(int added, int renamed, int removed, List<UUID> membersOfRenamed) {
    }

    private final AdminAccess access;
    private final AiosProperties props;
    private final AiosClient client;
    private final AiosLinkRepository links;
    private final DepartmentRepository departments;
    private final DepartmentService departmentService;
    private final AdminActions actions;
    private final TransactionTemplate tx;
    private final Clock clock;
    /** 拿名单和照着改要连着做完：不然慢的那次会拿旧名单把刚对上的部门当成「AIOS 没有了」 */
    private final ReentrantLock turn = new ReentrantLock();

    AiosLinks(AdminAccess access, AiosProperties props, AiosClient client, AiosLinkRepository links,
              DepartmentRepository departments, DepartmentService departmentService, AdminActions actions,
              TransactionTemplate tx, Clock clock) {
        this.access = access;
        this.props = props;
        this.client = client;
        this.links = links;
        this.departments = departments;
        this.departmentService = departmentService;
        this.actions = actions;
        this.tx = tx;
        this.clock = clock;
    }

    /** 本公司的部门现在跟不跟着 AIOS。公司管理员都能看，开始、停止只有超级管理员能做。 */
    State state(UUID actorId) {
        var companyId = access.requireSuperadmin(actorId);
        var link = links.find(companyId).orElse(null);
        boolean canManage = (props.configured() || link != null) && access.isPlatformAdmin(actorId);
        return new State(canManage, props.configured() && (canManage || link != null) ? props.organizationPage() : null,
            link == null ? null : new LinkView(link.entityId(), link.entityName(), link.lastOkAt(),
                link.problem() == null ? null : link.problem().name()));
    }

    /** 对照时看的：AIOS 现在有哪些集团、公司和部门。别家公司的管理员看不到（只有超级管理员能看）。 */
    List<Entity> catalog(UUID actorId) {
        requireManager(actorId);
        return fetchOrFail();
    }

    /**
     * 照对照表开始跟着 AIOS，或者改对照表。matches：chat 的部门 → AIOS 的部门，没写的是「只在 chat」。
     * 名单重新拿一次，按现在的来；选的部门刚被 AIOS 删了：409 aios_changed。
     */
    State start(UUID actorId, String entityId, Map<UUID, String> matches) {
        var companyId = requireManager(actorId);
        turn.lock();
        try {
            var entity = fetchOrFail().stream().filter(e -> e.id().equals(entityId)).findFirst()
                .orElseThrow(AiosLinks::changed);
            if (entity.departments().isEmpty()) {
                throw AiosProblem.empty_list.asError();
            }
            var known = entity.departments().stream().map(AiosClient.Department::id).collect(Collectors.toSet());
            if (!known.containsAll(matches.values())) {
                throw changed();
            }
            var changes = tx.execute(status -> {
                links.lock(companyId);
                var ours = departments.list(companyId).stream().map(DepartmentRepository.Row::id).collect(Collectors.toSet());
                if (!ours.containsAll(matches.keySet())) {
                    throw DepartmentService.notFound();
                }
                links.save(companyId, entity.id(), entity.name(), actorId, clock.instant());
                actions.record(companyId, actorId, null, "aios_link_start");
                return apply(companyId, entity, matches);
            });
            announce(changes);
        } finally {
            turn.unlock();
        }
        return state(actorId);
    }

    /** 不跟了：部门、名字、里面的人都留着，回到在 chat 里新建、改名、删除。 */
    void stop(UUID actorId) {
        var companyId = requireManager(actorId);
        tx.executeWithoutResult(status -> {
            links.lock(companyId);
            if (links.delete(companyId)) {
                departments.forgetAios(companyId);
                actions.record(companyId, actorId, null, "aios_link_stop");
            }
        });
    }

    /** 每分钟一次：拿一份名单，跟着的每家公司照着改。 */
    void syncAll() {
        turn.lock();
        try {
            var linked = links.all();
            if (linked.isEmpty()) {
                return;
            }
            List<Entity> entities;
            try {
                entities = client.fetch();
            } catch (AiosUnavailable e) {
                linked.forEach(link -> failed(link.companyId(), e.problem()));
                return;
            }
            for (var link : linked) {
                try {
                    sync(link, entities);
                } catch (DataAccessException e) {
                    // 正好有人在改同一个部门：这次不改，下一分钟再来
                    log.warn("aios.sync_failed company={}", link.companyId(), e);
                }
            }
        } finally {
            turn.unlock();
        }
    }

    private void sync(AiosLinkRepository.Link link, List<Entity> entities) {
        var companyId = link.companyId();
        var entity = entities.stream().filter(e -> e.id().equals(link.entityId())).findFirst().orElse(null);
        if (entity == null || entity.departments().isEmpty()) {
            failed(companyId, entity == null ? AiosProblem.entity_missing : AiosProblem.empty_list);
            return;
        }
        var changes = tx.execute(status -> {
            links.lock(companyId);
            // 拿名单的这一会儿里停掉了
            if (!links.linked(companyId)) {
                return null;
            }
            links.succeeded(companyId, entity.name(), clock.instant());
            return apply(companyId, entity, null);
        });
        if (changes != null) {
            announce(changes);
        }
    }

    /** 事务里照名单改部门。matches 是空的时候按已经对上的来。 */
    private Changes apply(UUID companyId, Entity entity, Map<UUID, String> matches) {
        var wanted = new LinkedHashMap<String, AiosClient.Department>();
        entity.departments().forEach(d -> wanted.put(d.id(), d));
        var rows = departments.list(companyId);

        // 谁对谁：先按对照，剩下的 AIOS 部门找同名的
        var pairs = new HashMap<String, DepartmentRepository.Row>();
        for (var row : rows) {
            var aiosId = matches == null ? row.aiosId() : matches.get(row.id());
            if (aiosId != null && wanted.containsKey(aiosId)) {
                pairs.put(aiosId, row);
            }
        }
        var paired = pairs.values().stream().map(DepartmentRepository.Row::id).collect(Collectors.toCollection(HashSet::new));
        for (var d : wanted.values()) {
            if (!pairs.containsKey(d.id())) {
                rows.stream().filter(r -> !paired.contains(r.id()) && called(r, AiosNames.clean(d.name()))).findFirst()
                    .ifPresent(r -> {
                        pairs.put(d.id(), r);
                        paired.add(r.id());
                    });
            }
        }

        // AIOS 没有了的：没人就删，有人就先留着。对照表里没对上的变回「只在 chat」；
        // 自动加进来、还空着的，对照时把它的 AIOS 部门给了别的部门：删掉，不留一个重复的空部门
        int removed = 0;
        var staying = new ArrayList<DepartmentRepository.Row>();
        for (var row : rows) {
            if (paired.contains(row.id()) || row.aiosId() == null) {
                staying.add(row);
            } else if (matches != null && !(untouched(row) && pairs.containsKey(row.aiosId()))) {
                departments.setAios(row.id(), null, false);
                staying.add(row);
            } else if (row.memberCount() == 0) {
                departments.detachDeletedUsers(row.id());
                departments.delete(row.id());
                removed++;
            } else {
                departments.setAios(row.id(), row.aiosId(), true);
                staying.add(row);
            }
        }

        var names = AiosNames.assign(entity.departments(), aiosId -> takenFor(pairs.get(aiosId), staying, paired));

        // 编号和名字都不能重复，两个部门可能正好对调：先都让开，再写新的
        var changing = pairs.entrySet().stream()
            .filter(e -> !e.getKey().equals(e.getValue().aiosId()) || e.getValue().aiosGone()
                || !names.get(e.getKey()).equals(e.getValue().nameEn()))
            .toList();
        changing.forEach(e -> departments.stepAside(e.getValue().id()));
        var members = new ArrayList<UUID>();
        int renamed = 0;
        for (var e : changing) {
            var row = e.getValue();
            var name = names.get(e.getKey());
            departments.follow(row.id(), e.getKey(), name);
            if (!Objects.equals(row.nameEn(), name)) {
                renamed++;
                members.addAll(departments.memberIds(row.id()));
            }
        }
        int added = 0;
        for (var d : wanted.values()) {
            if (!pairs.containsKey(d.id())) {
                departments.follow(departments.insert(companyId, null, names.get(d.id())), d.id(), names.get(d.id()));
                added++;
            }
        }
        if (added + renamed + removed > 0) {
            log.info("aios.departments company={} added={} renamed={} removed={}", companyId, added, renamed, removed);
        }
        return new Changes(added, renamed, removed, members);
    }

    /** 给 own 起名时别的部门占着的名字。跟着 AIOS 的那些英文名都要重起，只算它们的中文名。 */
    /** 没人、没起中文名、没图标：和刚从 AIOS 自动加进来时一样。对照页的 isUntouched（aiosMatch.ts）也这样认 */
    private static boolean untouched(DepartmentRepository.Row row) {
        return row.memberCount() == 0 && row.nameZh() == null && row.icon() == null;
    }

    private static Set<String> takenFor(DepartmentRepository.Row own, List<DepartmentRepository.Row> staying, Set<UUID> paired) {
        var taken = new HashSet<String>();
        for (var row : staying) {
            if (own != null && own.id().equals(row.id())) {
                continue;
            }
            if (row.nameZh() != null) {
                taken.add(AiosNames.key(row.nameZh()));
            }
            if (row.nameEn() != null && !paired.contains(row.id())) {
                taken.add(AiosNames.key(row.nameEn()));
            }
        }
        return taken;
    }

    private static boolean called(DepartmentRepository.Row row, String name) {
        return name.equalsIgnoreCase(row.nameZh()) || name.equalsIgnoreCase(row.nameEn());
    }

    private void announce(Changes changes) {
        departmentService.announceRename(changes.membersOfRenamed());
    }

    private void failed(UUID companyId, AiosProblem problem) {
        if (links.failed(companyId, problem)) {
            log.warn("aios.unavailable company={} problem={}", companyId, problem);
        }
    }

    private List<Entity> fetchOrFail() {
        try {
            return client.fetch();
        } catch (AiosUnavailable e) {
            throw e.problem().asError();
        }
    }

    /** 超级管理员，管的是自己公司的部门。 */
    private UUID requireManager(UUID actorId) {
        var companyId = access.requireSuperadmin(actorId);
        access.requirePlatformAdmin(actorId);
        return companyId;
    }

    private static ApiException changed() {
        return new ApiException(HttpStatus.CONFLICT, "aios_changed", "The AIOS list has just changed; check it again");
    }
}
