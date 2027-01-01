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
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 部门跟着 AIOS（ADR-0042）：有哪些部门、部门叫什么由 AIOS 的组织架构页定，每分钟去拿一次名单（AiosSyncJob）。
 * AIOS 的名字放在英文名那一格；中文名、图标、部门频道、谁在哪个部门还是在 chat 管。员工完全不跟。
 *
 * <p>一家公司连着 AIOS 的一个集团或公司，由超级管理员在「所有公司」定（开通时就连上）。**每家只问自己连着的那一个**，
 * 别的商户的部门不会拿到，也没有接口让公司管理员换一个来看。集团下面几家公司的部门都进同一家，名字前面写上是哪一家。
 * <ul>
 * <li>AIOS 改名，对上的部门跟着改；AIOS 新建的，chat 有同名的（只在 chat 的，或者 AIOS 删了又重建的）就对上它，没有就新建</li>
 * <li>AIOS 删了或停用了：里面没人就删掉，有人就先留着、标上 aios_gone_at，人移走以后再删</li>
 * <li>没对上的部门是「只在 chat」，不动；对错了由公司管理员在对照表里改，放开的只留中文名，AIOS 那个另外新建</li>
 * </ul>
 * 拿不到名单、名单不完整、商户停用了，或者对上过的部门一下子全没了：什么都不改，继续用上一次的。
 */
@Service
class AiosLinks {

    private static final Logger log = LoggerFactory.getLogger(AiosLinks.class);

    /** problem 是现在拿不到名单的原因（错误码 aios_ 后面那段），拿得到是 null。 */
    record LinkView(String entityName, Instant lastOkAt, String problem) {
    }

    /** 本公司自己的连接，没连是 null。page 是 AIOS 的组织架构页，没连的公司也是 null。 */
    record State(String page, LinkView link) {
    }

    /**
     * 对照表右边的一个 AIOS 部门。name 是它在 chat 里该叫的（集团下面公司的带公司名），company 是哪一家公司的，集团自己的是 null；
     * parent 是上一级部门的名字，最上面一级是 null。
     */
    record Choice(String id, String name, String company, String parent) {
    }

    /** 本公司连着的那个集团（公司）和它现在的部门。 */
    record OwnCatalog(String name, List<Choice> departments) {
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

    // ---- 公司管理员：自己公司的 ----

    /** 本公司的部门现在跟不跟着 AIOS。 */
    State state(UUID actorId) {
        var link = links.find(access.requireSuperadmin(actorId)).orElse(null);
        return link == null ? new State(null, null) : new State(props.configured() ? props.organizationPage() : null,
            new LinkView(link.entityName(), link.lastOkAt(), link.problem() == null ? null : link.problem().name()));
    }

    /** 对照时看的：本公司连着的那一个现在有哪些部门。 */
    OwnCatalog catalog(UUID actorId) {
        var entity = fetchOrFail(requireLink(access.requireSuperadmin(actorId)).entityId());
        var names = entity.departments().stream().collect(Collectors.toMap(AiosClient.Department::id, AiosClient.Department::name, (a, b) -> a));
        return new OwnCatalog(entity.name(), entity.departments().stream()
            .map(d -> new Choice(d.id(), AiosNames.full(d), d.company(), d.parentId() == null ? null : names.get(d.parentId()))).toList());
    }

    /**
     * 改对照表。matches：chat 的部门 → AIOS 的部门，没写的是「只在 chat」。
     * 名单重新拿一次，按现在的来；选的部门刚被 AIOS 删了：409 aios_changed。
     */
    State match(UUID actorId, Map<UUID, String> matches) {
        var companyId = access.requireSuperadmin(actorId);
        turn.lock();
        try {
            var entityId = requireLink(companyId).entityId();
            var entity = fetchOrFail(entityId);
            var problem = problemOf(companyId, entity);
            if (problem != null) {
                throw problem.asError();
            }
            var known = entity.departments().stream().map(AiosClient.Department::id).collect(Collectors.toSet());
            if (!known.containsAll(matches.values())) {
                throw changed();
            }
            var changes = tx.execute(status -> {
                links.lock(companyId);
                // 拿名单的这一会儿里断开了，或者断开又连了别的
                if (links.find(companyId).filter(now -> now.entityId().equals(entityId)).isEmpty()) {
                    throw notLinked();
                }
                var ours = departments.list(companyId).stream().map(DepartmentRepository.Row::id).collect(Collectors.toSet());
                if (!ours.containsAll(matches.keySet())) {
                    throw DepartmentService.notFound();
                }
                links.succeeded(companyId, entity, clock.instant());
                actions.record(companyId, actorId, null, "aios_match");
                return apply(companyId, entity, matches);
            });
            announce(changes);
        } finally {
            turn.unlock();
        }
        return state(actorId);
    }

    // ---- 超级管理员：「所有公司」 ----

    /** 这台服务器填了 AIOS：新公司只能从 AIOS 的集团或公司开。 */
    boolean configured() {
        return props.configured();
    }

    /** AIOS 的所有商户。调用方已经查过是超级管理员。 */
    List<AiosClient.Merchant> merchants() {
        return client.merchants();
    }

    /** 拿一个能开 chat 的集团或公司。AIOS 里没有了：409 aios_changed；商户还没激活、停用了：409 aios_merchant_not_active。 */
    Entity openable(String entityId) {
        Entity entity;
        try {
            entity = client.entity(entityId);
        } catch (AiosUnavailable e) {
            throw e.problem() == AiosProblem.entity_missing ? changed() : e.problem().asError();
        }
        if (!entity.inUse()) {
            throw new ApiException(HttpStatus.CONFLICT, "aios_merchant_not_active",
                "The merchant is not active in AIOS yet, or it was disabled");
        }
        return entity;
    }

    /**
     * 在调用方的事务里把公司连上，AIOS 的部门马上带进来（同名的对上，其余新建；公司原来的部门都留着）。
     * 调用方先 companies.lockForCreate()，同一个集团（公司）不会同时开给两家：已经开给别家 409 aios_entity_taken。
     */
    void attach(UUID actorId, UUID companyId, Entity entity) {
        if (links.companyOf(entity.id()).isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "aios_entity_taken", "This group or company already has a chat company");
        }
        links.insert(companyId, entity, actorId, clock.instant());
        actions.record(companyId, actorId, null, "aios_link_start");
        afterCommit(apply(companyId, entity, null));
    }

    /** 不跟了：部门、名字、里面的人都留着，回到在 chat 里新建、改名、删除。没连着也没关系。 */
    void stop(UUID actorId, UUID companyId) {
        tx.executeWithoutResult(status -> {
            links.lock(companyId);
            if (links.delete(companyId)) {
                departments.forgetAios(companyId);
                actions.record(companyId, actorId, null, "aios_link_stop");
            }
        });
    }

    // ---- 定时 ----

    /** 每分钟一次：跟着的每家公司各问各的。连不上、密钥不对时不用一家家问下去。 */
    void syncAll() {
        AiosProblem everywhere = null;
        for (var companyId : links.active()) {
            if (everywhere != null) {
                failed(companyId, everywhere);
                continue;
            }
            turn.lock();
            try {
                sync(companyId);
            } catch (AiosUnavailable e) {
                failed(companyId, e.problem());
                everywhere = e.everywhere() ? e.problem() : null;
            } catch (DataAccessException e) {
                // 正好有人在改同一个部门：这次不改，下一分钟再来
                log.warn("aios.sync_failed company={}", companyId, e);
            } finally {
                turn.unlock();
            }
        }
    }

    private void sync(UUID companyId) {
        var link = links.find(companyId).orElse(null);
        if (link == null) {
            return;
        }
        var entity = client.entity(link.entityId());
        var problem = problemOf(companyId, entity);
        if (problem != null) {
            throw new AiosUnavailable(problem);
        }
        var changes = tx.execute(status -> {
            links.lock(companyId);
            // 拿名单的这一会儿里断开了，或者断开又连了别的
            if (links.find(companyId).filter(now -> now.entityId().equals(link.entityId())).isEmpty()) {
                return null;
            }
            links.succeeded(companyId, entity, clock.instant());
            return apply(companyId, entity, null);
        });
        if (changes != null) {
            announce(changes);
        }
    }

    /** 名单拿到了，但不能照着改的原因；能照着改是 null。一个部门都还没建过的集团，空名单是对的。 */
    private AiosProblem problemOf(UUID companyId, Entity entity) {
        if (entity.merchant().disabled()) {
            return AiosProblem.merchant_disabled;
        }
        boolean emptied = entity.departments().isEmpty()
            && departments.list(companyId).stream().anyMatch(row -> row.aiosId() != null && !row.aiosGone());
        return emptied ? AiosProblem.empty_list : null;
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
                // 对照表里刚把它放开的不算：它的英文名就是这个 AIOS 部门的名字，算了就永远放不开
                rows.stream().filter(r -> !paired.contains(r.id()) && called(r, AiosNames.full(d))
                        && !(matches != null && d.id().equals(r.aiosId()) && !untouched(r))).findFirst()
                    .ifPresent(r -> {
                        pairs.put(d.id(), r);
                        paired.add(r.id());
                    });
            }
        }

        // AIOS 没有了的：没人就删，有人就先留着。对照表里没对上的变回「只在 chat」；
        // 自动加进来、还空着的，对照时把它的 AIOS 部门给了别的部门：删掉，不留一个重复的空部门
        int removed = 0;
        int renamed = 0;
        var members = new ArrayList<UUID>();
        var staying = new ArrayList<DepartmentRepository.Row>();
        for (var row : rows) {
            if (paired.contains(row.id()) || row.aiosId() == null) {
                staying.add(row);
            } else if (matches != null && !(untouched(row) && pairs.containsKey(row.aiosId()))) {
                departments.setAios(row.id(), null, false);
                // 放开了的：英文名是 AIOS 那个部门的，还给它，只留自己的中文名（没有中文名就只好留着）
                if (row.nameZh() != null && wanted.containsKey(row.aiosId())) {
                    departments.update(row.id(), row.nameZh(), null, row.icon());
                    staying.add(row.withoutEnglish());
                    renamed++;
                    members.addAll(departments.memberIds(row.id()));
                } else {
                    staying.add(row);
                }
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
                || !names.get(e.getKey()).equals(e.getValue().nameEn())
                || !Objects.equals(wanted.get(e.getKey()).company(), e.getValue().aiosCompany()))
            .toList();
        changing.forEach(e -> departments.stepAside(e.getValue().id()));
        for (var e : changing) {
            var row = e.getValue();
            var name = names.get(e.getKey());
            departments.follow(row.id(), e.getKey(), name, wanted.get(e.getKey()).company());
            if (!Objects.equals(row.nameEn(), name)) {
                renamed++;
                members.addAll(departments.memberIds(row.id()));
            }
        }
        int added = 0;
        for (var d : wanted.values()) {
            if (!pairs.containsKey(d.id())) {
                departments.follow(departments.insert(companyId, null, names.get(d.id())), d.id(), names.get(d.id()), d.company());
                added++;
            }
        }
        if (added + renamed + removed > 0) {
            log.info("aios.departments company={} added={} renamed={} removed={}", companyId, added, renamed, removed);
        }
        return new Changes(added, renamed, removed, members);
    }

    /** 没人、没起中文名、没图标：和刚从 AIOS 自动加进来时一样。对照页的 isUntouched（aiosMatch.ts）也这样认 */
    private static boolean untouched(DepartmentRepository.Row row) {
        return row.memberCount() == 0 && row.nameZh() == null && row.icon() == null;
    }

    /** 给 own 起名时别的部门占着的名字。跟着 AIOS 的那些英文名都要重起，只算它们的中文名。 */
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

    /** 在调用方的事务里改的：等提交以后才推新的部门名。 */
    private void afterCommit(Changes changes) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                announce(changes);
            }
        });
    }

    private void announce(Changes changes) {
        departmentService.announceRename(changes.membersOfRenamed());
    }

    private void failed(UUID companyId, AiosProblem problem) {
        if (links.failed(companyId, problem)) {
            log.warn("aios.unavailable company={} problem={}", companyId, problem);
        }
    }

    private Entity fetchOrFail(String entityId) {
        try {
            return client.entity(entityId);
        } catch (AiosUnavailable e) {
            throw e.problem().asError();
        }
    }

    private AiosLinkRepository.Link requireLink(UUID companyId) {
        return links.find(companyId).orElseThrow(AiosLinks::notLinked);
    }

    private static ApiException notLinked() {
        return new ApiException(HttpStatus.CONFLICT, "aios_not_linked", "This company does not follow AIOS");
    }

    private static ApiException changed() {
        return new ApiException(HttpStatus.CONFLICT, "aios_changed", "The AIOS list has just changed; check it again");
    }
}
