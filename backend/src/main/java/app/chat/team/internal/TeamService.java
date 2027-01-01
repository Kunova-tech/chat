package app.chat.team.internal;

import app.chat.identity.AdminAuditLog;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserEvents.CompanyDeleting;
import app.chat.identity.UserEvents.UserDeleted;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.web.ApiException;
import app.chat.team.Role;
import app.chat.team.TeamEvents.MemberJoined;
import app.chat.team.TeamEvents.MemberRemoved;
import app.chat.team.TeamEvents.TeamChanged;
import app.chat.team.TeamEvents.TeamCreated;
import app.chat.team.TeamEvents.TeamDeleted;
import app.chat.team.internal.TeamDtos.AdminTeam;
import app.chat.team.internal.TeamDtos.Leader;
import app.chat.team.internal.TeamDtos.Member;
import app.chat.team.internal.TeamDtos.Team;
import app.chat.team.internal.TeamRepository.MemberRow;
import app.chat.team.internal.TeamRepository.TeamRow;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 团队和成员。团队只有公司管理员能建、改名、删、管成员（ADR-0010、ADR-0019）：
 * 普通用户对自己所在的团队调管理接口返回 403，对别的团队或不存在的团队返回 404。
 * 管理员不是成员也能管，但看不到频道（频道那边照旧按成员算）。团队可以没有负责人、没有成员。
 * 团队属于一家公司（ADR-0025）：管理员只看得到、管得了自己公司的团队，别的公司的团队对他一律 404；
 * 成员也只能是同公司的在职账号，团队名只在公司里不能重名。
 */
@Service
class TeamService {

    private final TeamRepository teams;
    private final UserDirectory users;
    private final ApplicationEventPublisher events;
    private final AdminAuditLog audit;
    private final TeamIconStorage icons;
    private final EventPusher pusher;

    TeamService(TeamRepository teams, UserDirectory users, ApplicationEventPublisher events, AdminAuditLog audit,
                TeamIconStorage icons, EventPusher pusher) {
        this.teams = teams;
        this.users = users;
        this.events = events;
        this.audit = audit;
        this.icons = icons;
        this.pusher = pusher;
    }

    /** 我所在的团队（管理员也只列自己是成员的；所有团队看 allTeams）。自己拖着排过的按排好的，其余按入队先后。 */
    List<Team> myTeams(UUID userId) {
        return teams.findForUser(userId).stream().map(this::dto).toList();
    }

    /**
     * 我拖着排好的团队顺序（只影响自己）。ids 要全是我所在的团队、不能重复，否则 404 / 400；
     * 存好后推 teams.order 给我自己的其他设备。
     */
    @Transactional
    void setOrder(UUID userId, List<UUID> ids) {
        if (new java.util.HashSet<>(ids).size() != ids.size()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_team_order", "ids must not repeat");
        }
        if (!ids.isEmpty() && teams.countMine(userId, ids) != ids.size()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "team_not_found", "Team not found");
        }
        teams.setOrder(userId, ids);
        pusher.push(List.of(userId), RealtimeEvent.of("teams.order", null, null, new TeamDtos.TeamOrder(ids)));
    }

    /** 管理员看自己公司的所有团队，带成员数和负责人。 */
    List<AdminTeam> allTeams(UUID adminId) {
        var companyId = companyOf(adminId);
        var leaders = teams.leaders(companyId);
        var people = users.findAll(leaders.values().stream().flatMap(List::stream).distinct().toList());
        return teams.findAll(companyId).stream().map(row -> new AdminTeam(row.id(), row.name(), row.memberCount(),
            leaders.getOrDefault(row.id(), List.of()).stream()
                .filter(people::containsKey)
                .map(id -> new Leader(id, people.get(id).displayName())).toList(), icons.url(row.id()))).toList();
    }

    /**
     * 建团队：只有管理员。建团队的管理员自动成为负责人（不想留可以在管理团队里移出自己，ADR-0019）；
     * leaderIds 当负责人，memberIds 当成员，都得是在职账号。同一个人只加一次，管理员自己出现在 memberIds 里也算负责人。
     * 团队名不能和本公司别的团队重名（去掉首尾空格、不分大小写比），重名返回 409 team_name_taken。
     */
    @Transactional
    Team create(UUID adminId, String name, List<UUID> memberIds, List<UUID> leaderIds) {
        if (!users.isAdmin(adminId)) {
            throw ApiException.forbidden();
        }
        var admin = users.find(adminId).orElseThrow();
        var cleanName = name.trim();
        requireNameFree(admin.companyId(), cleanName, null);
        var leaders = new LinkedHashSet<UUID>();
        leaders.add(adminId);
        leaders.addAll(leaderIds == null ? List.<UUID>of() : leaderIds);
        var members = new LinkedHashSet<>(memberIds == null ? List.<UUID>of() : memberIds);
        members.removeAll(leaders);
        requireActive(adminId, concat(leaders, members));

        var id = teams.create(cleanName, adminId, admin.companyId());
        events.publishEvent(new TeamCreated(id, adminId, admin.locale()));
        audit.recordTeamAction(adminId, id, null, "team_create");
        var people = new LinkedHashMap<UUID, Role>();
        leaders.forEach(leader -> people.put(leader, Role.ADMIN));
        members.forEach(member -> people.put(member, Role.MEMBER));
        join(id, adminId, admin.companyId(), people, true);
        return dto(teams.find(id, adminId).orElseThrow());
    }

    /** 我是成员才能看团队本身；不是成员（包括管理员）当作不存在。 */
    Team get(UUID teamId, UUID userId) {
        return dto(requireMember(teamId, userId));
    }

    @Transactional
    Team rename(UUID teamId, UUID userId, String name) {
        var team = requireManager(teamId, userId);
        requireNameFree(team.companyId(), name.trim(), teamId);
        teams.rename(teamId, name.trim());
        audit.recordTeamAction(userId, teamId, null, "team_rename");
        // 团队里的人左栏的名字要跟着变
        changed(teamId, team.companyId());
        return dto(teams.find(teamId, userId).orElseThrow());
    }

    /** 管理员删团队：频道、频道消息和文件都没了，不碰私聊和小群。 */
    @Transactional
    void delete(UUID teamId, UUID userId) {
        requireManager(teamId, userId);
        teams.lock(teamId);
        // 先通知再删：会话模块要在频道还在的时候查频道成员，文件模块要在记录还在的时候查文件
        events.publishEvent(new TeamDeleted(teamId, teams.memberIds(teamId)));
        teams.delete(teamId);
        audit.recordTeamAction(userId, teamId, null, "team_delete");
        deleteIconAfterCommit(teamId);
    }

    /** 成员可以看自己团队的成员；管理员不是成员也能看。 */
    List<Member> members(UUID teamId, UUID userId) {
        var team = requireVisible(teamId, userId);
        boolean company = users.isAdmin(userId);
        var rows = teams.members(teamId);
        var people = users.findAll(rows.stream().map(MemberRow::userId).toList());
        return rows.stream().map(row -> {
            // 只有管理员、负责人和本人能看到邮箱
            boolean showEmail = company || team.role() == Role.ADMIN || row.userId().equals(userId);
            var person = people.get(row.userId());
            return new Member(row.userId(),
                person == null ? "" : person.displayName(),
                showEmail && person != null ? person.email() : null,
                row.role().value(), row.joinedAt(), person == null ? null : person.avatarUrl(),
                person == null ? null : person.department(), person == null ? List.of() : person.departments());
        }).toList();
    }

    /** 加人（已经在里面的不动），返回现在的全部成员。 */
    @Transactional
    List<Member> addMembers(UUID teamId, UUID actorId, Collection<UUID> userIds, Role role) {
        var team = requireManager(teamId, actorId);
        var wanted = new LinkedHashMap<UUID, Role>();
        userIds.forEach(id -> wanted.put(id, role));
        requireActive(actorId, wanted.keySet());
        teams.lock(teamId);
        join(teamId, actorId, team.companyId(), wanted, false);
        return members(teamId, actorId);
    }

    /** 本来就是这个角色：什么都没变，不记操作记录、不推送。 */
    @Transactional
    Member changeRole(UUID teamId, UUID actorId, UUID targetId, Role role) {
        var team = requireManager(teamId, actorId);
        teams.lock(teamId);
        var current = teams.roleOf(teamId, targetId).orElseThrow(TeamService::memberNotFound);
        if (current != role) {
            teams.setRole(teamId, targetId, role);
            audit.recordTeamAction(actorId, teamId, targetId, "team_change_role");
            // 他能不能建频道变了，别人看到的成员名单也变了
            changed(teamId, team.companyId());
        }
        return members(teamId, actorId).stream()
            .filter(m -> m.userId().equals(targetId)).findFirst().orElseThrow();
    }

    /** 管理员把人移出团队（成员自己不能退）。对方的私聊和小群不受影响，频道由会话模块收拾。 */
    @Transactional
    void removeMember(UUID teamId, UUID actorId, UUID targetId) {
        var team = requireManager(teamId, actorId);
        teams.lock(teamId);
        teams.roleOf(teamId, targetId).orElseThrow(TeamService::memberNotFound);
        teams.removeMember(teamId, targetId);
        audit.recordTeamAction(actorId, teamId, targetId, "team_remove_member");
        events.publishEvent(new MemberRemoved(teamId, targetId));
        changed(teamId, team.companyId());
    }

    /**
     * 超级管理员永久删除一家公司：它的每个团队都像管理员删团队那样删掉（先发 TeamDeleted，会话模块收拾频道推送，
     * 文件模块记下频道里的文件），团队图标事务提交后删。不记团队操作记录：记录跟着公司一起删了
     */
    @EventListener
    void on(CompanyDeleting event) {
        for (var team : teams.findAll(event.companyId())) {
            teams.lock(team.id());
            events.publishEvent(new TeamDeleted(team.id(), teams.memberIds(team.id())));
            teams.delete(team.id());
            deleteIconAfterCommit(team.id());
        }
    }

    /** 管理员删除了这个员工：移出他所在的每个团队，和管理员移人一样记操作记录、发 MemberRemoved（频道由会话模块收拾）。 */
    @EventListener
    void on(UserDeleted event) {
        for (var team : teams.findForUser(event.userId())) {
            removeDeleted(team, event.actorId(), event.userId());
        }
    }

    private void removeDeleted(TeamRow team, UUID actorId, UUID userId) {
        var teamId = team.id();
        teams.lock(teamId);
        if (teams.roleOf(teamId, userId).isEmpty()) {
            return;
        }
        teams.removeMember(teamId, userId);
        audit.recordTeamAction(actorId, teamId, userId, "team_remove_member");
        events.publishEvent(new MemberRemoved(teamId, userId));
        changed(teamId, team.companyId());
    }

    /**
     * 把人加进团队，每个真正加进去的人记一条操作记录（已经在里面的不记）。人都加好了先说一次「团队变了」
     * （新人的左栏先出现这个团队，别人的页面也只刷新一次），再一个个进频道。
     */
    private void join(UUID teamId, UUID actorId, UUID companyId, Map<UUID, Role> people, boolean onCreate) {
        var added = new LinkedHashMap<UUID, Role>();
        people.forEach((userId, role) -> {
            if (teams.addMember(teamId, userId, role)) {
                audit.recordTeamAction(actorId, teamId, userId, "team_add_member");
                added.put(userId, role);
            }
        });
        if (added.isEmpty()) {
            return;
        }
        changed(teamId, companyId);
        added.forEach((userId, role) -> events.publishEvent(new MemberJoined(teamId, userId, role, onCreate)));
    }

    /** 团队变了：团队里的人，和不在团队里也能管它的公司管理员，页面都重新拉一次。 */
    private void changed(UUID teamId, UUID companyId) {
        var audience = new LinkedHashSet<>(teams.memberIds(teamId));
        audience.addAll(users.companyAdmins(companyId));
        events.publishEvent(new TeamChanged(teamId, List.copyOf(audience)));
    }

    /**
     * 本公司别的团队已经叫这个名字就 409（只改大小写、改成自己原来的名字不算）。库里已有的重名不管，
     * 别的公司的团队叫什么也不管。
     */
    private void requireNameFree(UUID companyId, String name, UUID exceptTeamId) {
        if (teams.nameTaken(companyId, name, exceptTeamId)) {
            throw new ApiException(HttpStatus.CONFLICT, "team_name_taken", "A team with this name already exists");
        }
    }

    /** 每个人都得是和 actor 同公司的在职账号。 */
    private void requireActive(UUID actorId, Collection<UUID> userIds) {
        if (!users.colleaguesAmong(actorId, userIds).containsAll(userIds)) {
            throw ApiException.invalidField("userIds", "invalid", "Everyone must be an active colleague");
        }
    }

    /** 团队存在，而且是成员、或者是团队所在公司的管理员才算看得见；不然 404。 */
    TeamRow requireVisible(UUID teamId, UUID userId) {
        var team = teams.find(teamId, userId).orElseThrow(TeamService::teamNotFound);
        if (team.role() == null && !companyAdmin(team, userId)) {
            throw teamNotFound();
        }
        return team;
    }

    /** 是这个团队所在公司的管理员（别的公司的管理员不算）。 */
    private boolean companyAdmin(TeamRow team, UUID userId) {
        return users.isAdmin(userId) && team.companyId().equals(companyOf(userId));
    }

    private UUID companyOf(UUID userId) {
        return users.find(userId).map(app.chat.identity.UserSummary::companyId).orElseThrow();
    }

    TeamRow requireMember(UUID teamId, UUID userId) {
        var team = teams.find(teamId, userId).orElseThrow(TeamService::teamNotFound);
        if (team.role() == null) {
            throw teamNotFound();
        }
        return team;
    }

    /** 管理接口的门：看不见的团队 404；看得见但不是这家公司的管理员 403。 */
    TeamRow requireManager(UUID teamId, UUID userId) {
        var team = requireVisible(teamId, userId);
        if (!companyAdmin(team, userId)) {
            throw ApiException.forbidden();
        }
        return team;
    }

    Team dto(TeamRow row) {
        return new Team(row.id(), row.name(), row.role() == null ? null : row.role().value(), row.memberCount(),
            icons.url(row.id()));
    }

    /** 团队删掉了，图标文件在事务提交后删（回滚了就留着）；删不掉不影响删团队。 */
    private void deleteIconAfterCommit(UUID teamId) {
        Runnable remove = () -> {
            try {
                icons.delete(teamId);
            } catch (java.io.IOException | RuntimeException e) {
                org.slf4j.LoggerFactory.getLogger(TeamService.class).warn("team_icon.delete_failed team={}", teamId);
            }
        };
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    remove.run();
                }
            });
        } else {
            remove.run();
        }
    }

    private static List<UUID> concat(Collection<UUID> first, Collection<UUID> second) {
        var all = new ArrayList<UUID>(first);
        all.addAll(second);
        return all;
    }

    private static ApiException teamNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "team_not_found", "Team not found");
    }

    private static ApiException memberNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "member_not_found", "Not a member of this team");
    }
}
