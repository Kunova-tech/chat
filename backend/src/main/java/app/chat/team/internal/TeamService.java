package app.chat.team.internal;

import app.chat.identity.UserDirectory;
import app.chat.team.TeamEvents.MemberJoined;
import app.chat.team.TeamEvents.MemberRemoved;
import app.chat.team.TeamEvents.TeamCreated;
import app.chat.team.TeamEvents.TeamDeleted;
import org.springframework.context.ApplicationEventPublisher;
import app.chat.shared.web.ApiException;
import app.chat.team.Role;
import app.chat.team.internal.TeamDtos.Member;
import app.chat.team.internal.TeamDtos.Team;
import app.chat.team.internal.TeamRepository.TeamRow;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 团队和成员。所有权限检查都在这里（ADR-0010）：
 * 不是成员一律当作团队不存在（404），是成员但角色不够返回 403。
 */
@Service
class TeamService {

    private final TeamRepository teams;
    private final UserDirectory users;
    private final ApplicationEventPublisher events;

    TeamService(TeamRepository teams, UserDirectory users, ApplicationEventPublisher events) {
        this.teams = teams;
        this.users = users;
        this.events = events;
    }

    List<Team> myTeams(UUID userId) {
        return teams.findForUser(userId).stream().map(TeamService::dto).toList();
    }

    @Transactional
    Team create(UUID userId, String name, String creatorLocale) {
        var companyId = users.find(userId).orElseThrow().companyId();
        var id = teams.create(name.trim(), userId, companyId);
        teams.addMember(id, userId, Role.ADMIN);
        events.publishEvent(new TeamCreated(id, userId, creatorLocale));
        events.publishEvent(new MemberJoined(id, userId, Role.ADMIN));
        return dto(teams.findForUser(id, userId).orElseThrow());
    }

    /** 邀请链接加入时调用。已经是成员时返回 false。 */
    boolean addMember(UUID teamId, UUID userId, Role role) {
        if (!teams.addMember(teamId, userId, role)) {
            return false;
        }
        events.publishEvent(new MemberJoined(teamId, userId, role));
        return true;
    }

    Team get(UUID teamId, UUID userId) {
        return dto(requireMember(teamId, userId));
    }

    @Transactional
    Team rename(UUID teamId, UUID userId, String name) {
        requireAdmin(teamId, userId);
        teams.rename(teamId, name.trim());
        return get(teamId, userId);
    }

    List<Member> members(UUID teamId, UUID userId) {
        var me = requireMember(teamId, userId);
        var rows = teams.members(teamId);
        var people = users.findAll(rows.stream().map(TeamRepository.MemberRow::userId).toList());
        return rows.stream().map(row -> {
            var person = people.get(row.userId());
            // 只有管理员和本人能看到邮箱
            boolean showEmail = me.role() == Role.ADMIN || row.userId().equals(userId);
            return new Member(row.userId(),
                person == null ? "" : person.displayName(),
                showEmail && person != null ? person.email() : null,
                row.role().value(), row.joinedAt(), person == null ? null : person.avatarUrl());
        }).toList();
    }

    @Transactional
    Member changeRole(UUID teamId, UUID actorId, UUID targetId, Role role) {
        requireAdmin(teamId, actorId);
        teams.lock(teamId);
        var current = teams.roleOf(teamId, targetId).orElseThrow(TeamService::memberNotFound);
        if (current == Role.ADMIN && role != Role.ADMIN && teams.adminCount(teamId) <= 1) {
            throw lastAdmin();
        }
        teams.setRole(teamId, targetId, role);
        return members(teamId, actorId).stream()
            .filter(m -> m.userId().equals(targetId)).findFirst().orElseThrow();
    }

    /**
     * 管理员移除别人，或者任何人自己退出。团队里只剩自己时退出就是删除团队（页面上会先确认）。
     * 唯一的管理员退出时，管理员交给入队最早的人（先找成员，没有成员才找访客），团队总有一个管理员。
     */
    @Transactional
    void removeMember(UUID teamId, UUID actorId, UUID targetId) {
        var actor = requireMember(teamId, actorId);
        if (!actorId.equals(targetId) && actor.role() != Role.ADMIN) {
            throw ApiException.forbidden();
        }
        teams.lock(teamId);
        var target = teams.roleOf(teamId, targetId).orElseThrow(TeamService::memberNotFound);
        if (actorId.equals(targetId) && teams.memberCount(teamId) == 1) {
            events.publishEvent(new MemberRemoved(teamId, targetId));
            events.publishEvent(new TeamDeleted(teamId));
            teams.delete(teamId);
            return;
        }
        if (target == Role.ADMIN && teams.adminCount(teamId) <= 1) {
            // 只有自己退出会走到这里：移除别人的人本身是管理员，管理员至少有两个
            var successor = successor(teamId, targetId).orElseThrow(TeamService::lastAdmin);
            teams.setRole(teamId, successor, Role.ADMIN);
        }
        teams.removeMember(teamId, targetId);
        events.publishEvent(new MemberRemoved(teamId, targetId));
    }

    /** 唯一的管理员走了以后接手的人：入队最早的成员，没有成员就是入队最早的访客 */
    private Optional<UUID> successor(UUID teamId, UUID leavingId) {
        var others = teams.members(teamId).stream().filter(m -> !m.userId().equals(leavingId)).toList();
        return others.stream().filter(m -> m.role() == Role.MEMBER).findFirst()
            .or(() -> others.stream().findFirst())
            .map(TeamRepository.MemberRow::userId);
    }

    TeamRow requireMember(UUID teamId, UUID userId) {
        return teams.findForUser(teamId, userId).orElseThrow(
            () -> new ApiException(HttpStatus.NOT_FOUND, "team_not_found", "Team not found"));
    }

    TeamRow requireAdmin(UUID teamId, UUID userId) {
        var team = requireMember(teamId, userId);
        if (team.role() != Role.ADMIN) {
            throw ApiException.forbidden();
        }
        return team;
    }


    static Team dto(TeamRow row) {
        return new Team(row.id(), row.name(), row.role().value(), row.memberCount());
    }

    private static ApiException memberNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "member_not_found", "Not a member of this team");
    }

    private static ApiException lastAdmin() {
        return new ApiException(HttpStatus.CONFLICT, "last_admin", "A team needs at least one admin");
    }
}
