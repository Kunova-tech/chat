package app.chat.team.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import app.chat.team.Role;
import app.chat.team.internal.InviteRepository.InviteRow;
import app.chat.team.internal.TeamDtos.Invite;
import app.chat.team.internal.TeamDtos.InvitePreview;
import app.chat.team.internal.TeamDtos.Team;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 邀请链接：创建、列出、撤销（管理员），预览和加入（任何拿到链接的人）。 */
@Service
class InviteService {

    private final InviteRepository invites;
    private final TeamRepository teams;
    private final TeamService teamService;
    private final UserDirectory users;
    private final String publicUrl;

    InviteService(InviteRepository invites, TeamRepository teams, TeamService teamService, UserDirectory users,
                  @Value("${chat.public-url}") String publicUrl) {
        this.invites = invites;
        this.teams = teams;
        this.teamService = teamService;
        this.users = users;
        this.publicUrl = publicUrl.replaceAll("/+$", "");
    }

    @Transactional
    Invite create(UUID teamId, UUID userId, Role role, int expiresInHours, Integer maxUses) {
        teamService.requireAdmin(teamId, userId);
        if (role == Role.ADMIN) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "Invites cannot grant admin");
        }
        var created = invites.create(teamId, role, userId, expiresInHours, maxUses);
        var row = invites.find(teamId, created.id()).orElseThrow();
        return dto(row, publicUrl + "/invite/" + created.token());
    }

    List<Invite> list(UUID teamId, UUID userId) {
        teamService.requireAdmin(teamId, userId);
        var rows = invites.list(teamId);
        var people = users.findAll(rows.stream().map(InviteRow::createdBy).distinct().toList());
        return rows.stream().map(row -> {
            var person = people.get(row.createdBy());
            return new Invite(row.id(), row.role().value(), row.status(), row.expiresAt(), row.maxUses(),
                row.usedCount(), row.createdAt(), person == null ? "" : person.displayName(), null);
        }).toList();
    }

    @Transactional
    void revoke(UUID teamId, UUID userId, UUID inviteId) {
        teamService.requireAdmin(teamId, userId);
        invites.find(teamId, inviteId).orElseThrow(
            () -> new ApiException(HttpStatus.NOT_FOUND, "invite_not_found", "Invite not found"));
        invites.revoke(inviteId);
    }

    InvitePreview preview(String token, UUID viewerId) {
        var invite = sameCompany(invites.findByToken(token, false).orElse(null), viewerId);
        usable(invite);
        var teamName = teams.findName(invite.teamId()).orElseThrow(InviteService::invalid);
        var inviter = users.find(invite.createdBy()).map(u -> u.displayName()).orElse("");
        boolean member = teams.roleOf(invite.teamId(), viewerId).isPresent();
        return new InvitePreview(teamName, inviter, invite.role().value(), teams.memberCount(invite.teamId()),
            invite.teamId(), member);
    }

    /** 加入团队。已经是成员时直接返回团队，不占用次数。 */
    @Transactional
    Team accept(String token, UUID userId) {
        var invite = sameCompany(invites.findByToken(token, true).orElse(null), userId);
        if (teams.roleOf(invite.teamId(), userId).isPresent()) {
            return teamService.get(invite.teamId(), userId);
        }
        usable(invite);
        teamService.addMember(invite.teamId(), userId, invite.role());
        invites.incrementUse(invite.id());
        return teamService.get(invite.teamId(), userId);
    }

    private Invite dto(InviteRow row, String url) {
        var creator = users.find(row.createdBy()).map(u -> u.displayName()).orElse("");
        return new Invite(row.id(), row.role().value(), row.status(), row.expiresAt(), row.maxUses(),
            row.usedCount(), row.createdAt(), creator, url);
    }

    /**
     * 邀请只在同一家公司内有效。链接不存在和团队在别的公司都回 404，
     * 并且先于「链接是否过期」检查，外人看不出链接存不存在。
     */
    private InviteRow sameCompany(InviteRow invite, UUID userId) {
        if (invite == null) {
            throw notFound();
        }
        var teamCompany = teams.findCompany(invite.teamId()).orElse(null);
        var userCompany = users.find(userId).map(u -> u.companyId()).orElse(null);
        if (teamCompany == null || !teamCompany.equals(userCompany)) {
            throw notFound();
        }
        return invite;
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "invite_not_found", "Invite not found");
    }

    private static InviteRow usable(InviteRow invite) {
        if (invite == null || !invite.usable()) {
            throw invalid();
        }
        return invite;
    }

    private static ApiException invalid() {
        return new ApiException(HttpStatus.GONE, "invite_invalid", "This invite link is invalid or has expired");
    }
}
