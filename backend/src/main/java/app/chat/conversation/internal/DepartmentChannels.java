package app.chat.conversation.internal;

import app.chat.identity.UserDirectory;
import app.chat.identity.UserEvents.DepartmentChanged;
import app.chat.shared.web.ApiException;
import app.chat.team.TeamJoining;
import app.chat.team.TeamMembership;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 部门频道（V69，表 department_channels）：管理员给部门连一个频道，部门里的人自动在这个频道里。
 * - 连上时，部门里现在在职的人都加进去（先进频道所在的团队，当普通成员）。
 * - 之后有人进了部门（加人、移到、改资料卡的部门、添加员工时填了部门）：加进团队和频道；离开部门：退出这个频道，团队不动。
 * - 只能连默认频道或选人的频道（私密频道）：标准频道本来就是团队全员，不能单独进出；话题、工作组不行。
 * - 换成别的频道、取消连接时，已经在旧频道里的人不动（管理员自己去频道里移）。
 * 部门属于账号模块，这里只存连接，部门是不是管理员公司的经 UserDirectory 问。
 */
@Service
class DepartmentChannels {

    /** 一个部门连着的频道。 */
    record Link(UUID departmentId, UUID channelId, String channelName, UUID teamId, String teamName,
                boolean isDefault, boolean isPrivate) {
    }

    /** 能连的频道：公司里每个团队的默认频道和选人的频道。 */
    record Option(UUID channelId, String name, UUID teamId, String teamName, boolean isDefault, boolean isPrivate) {
    }

    record Overview(List<Link> links, List<Option> options) {
    }

    /** 连好以后：连着的频道（取消连接是 null），和这次加进频道的人数。 */
    record Linked(Link link, int added) {
    }

    private record ChannelRow(UUID id, String name, UUID teamId, boolean isDefault, boolean isPrivate) {
    }

    private final JdbcClient jdbc;
    private final UserDirectory users;
    private final TeamMembership teams;
    private final TeamJoining joining;
    private final ConversationService conversations;

    DepartmentChannels(JdbcClient jdbc, UserDirectory users, TeamMembership teams, TeamJoining joining,
                       ConversationService conversations) {
        this.jdbc = jdbc;
        this.users = users;
        this.teams = teams;
        this.joining = joining;
        this.conversations = conversations;
    }

    /** 管理后台「部门」页：哪个部门连着哪个频道，和能选的频道。 */
    Overview overview(UUID adminId) {
        var teamNames = teams.companyTeams(requireAdmin(adminId));
        var channels = channels(teamNames);
        var byId = new java.util.HashMap<UUID, ChannelRow>();
        channels.forEach(c -> byId.put(c.id(), c));
        var links = new ArrayList<Link>();
        if (!byId.isEmpty()) {
            jdbc.sql("SELECT department_id, channel_id FROM department_channels WHERE channel_id IN (:ids)")
                .param("ids", byId.keySet())
                .query((rs, n) -> new UUID[] {rs.getObject(1, UUID.class), rs.getObject(2, UUID.class)})
                .list()
                .forEach(pair -> links.add(link(pair[0], byId.get(pair[1]), teamNames)));
        }
        var options = channels.stream()
            .map(c -> new Option(c.id(), c.name(), c.teamId(), teamNames.get(c.teamId()), c.isDefault(), c.isPrivate()))
            .toList();
        return new Overview(links, options);
    }

    /**
     * 给部门连频道（channelId 为 null 是取消连接）。部门不是本公司的 404 department_not_found；
     * 频道不是本公司的 404 channel_not_found；标准频道、话题、工作组 400 channel_not_linkable。
     */
    @Transactional
    Linked link(UUID adminId, UUID departmentId, UUID channelId) {
        var companyId = requireAdmin(adminId);
        if (!users.departmentCompany(departmentId).map(companyId::equals).orElse(false)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "department_not_found", "No such department in this company");
        }
        if (channelId == null) {
            jdbc.sql("DELETE FROM department_channels WHERE department_id = :d").param("d", departmentId).update();
            return new Linked(null, 0);
        }
        var teamNames = teams.companyTeams(companyId);
        var channel = channel(channelId).filter(c -> teamNames.containsKey(c.teamId()))
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "channel_not_found", "No such channel in this company"));
        if (!channel.isDefault() && !channel.isPrivate()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "channel_not_linkable",
                "Pick the team's default channel or a channel with picked members");
        }
        jdbc.sql("""
                INSERT INTO department_channels (department_id, channel_id, linked_by) VALUES (:d, :c, :by)
                ON CONFLICT (department_id) DO UPDATE SET channel_id = :c, linked_by = :by, linked_at = now()
                """)
            .param("d", departmentId).param("c", channelId).param("by", adminId).update();
        var added = 0;
        for (var userId : users.departmentMembers(departmentId)) {
            added += join(channel, userId, adminId) ? 1 : 0;
        }
        return new Linked(link(departmentId, channel, teamNames), added);
    }

    /** 有人换了部门（在改部门的事务里）：退出旧部门的频道，进新部门的频道。两个部门连着同一个频道就不动。 */
    @EventListener
    void on(DepartmentChanged event) {
        var from = Optional.ofNullable(event.fromDepartmentId()).flatMap(this::channelOf);
        var to = Optional.ofNullable(event.toDepartmentId()).flatMap(this::channelOf);
        if (from.isPresent() && !from.map(ChannelRow::id).equals(to.map(ChannelRow::id))) {
            conversations.departmentLeft(from.get().id(), event.userId());
        }
        if (to.isPresent() && !users.activeAmong(List.of(event.userId())).isEmpty()) {
            join(to.get(), event.userId(), event.actorId());
        }
    }

    /** 先进团队（普通成员），再进频道。返回是不是新进了频道。 */
    private boolean join(ChannelRow channel, UUID userId, UUID actorId) {
        joining.joinAsMember(channel.teamId(), userId, actorId);
        return !conversations.departmentJoined(channel.id(), channel.teamId(), List.of(userId)).isEmpty();
    }

    private UUID requireAdmin(UUID adminId) {
        if (!users.isAdmin(adminId)) {
            throw ApiException.forbidden();
        }
        return users.find(adminId).orElseThrow(ApiException::forbidden).companyId();
    }

    private Optional<ChannelRow> channelOf(UUID departmentId) {
        return jdbc.sql("SELECT channel_id FROM department_channels WHERE department_id = :d")
            .param("d", departmentId).query(UUID.class).optional().flatMap(this::channel);
    }

    /** 一个频道本身（不是话题、工作组）。 */
    private Optional<ChannelRow> channel(UUID channelId) {
        return jdbc.sql("""
                SELECT id, name, team_id, is_default, is_private FROM conversations
                 WHERE id = :id AND type = 'channel' AND parent_id IS NULL AND NOT workgroup
                """)
            .param("id", channelId)
            .query((rs, n) -> new ChannelRow(rs.getObject("id", UUID.class), rs.getString("name"),
                rs.getObject("team_id", UUID.class), rs.getBoolean("is_default"), rs.getBoolean("is_private")))
            .optional();
    }

    /** 这些团队里能连的频道：默认频道在前，再按名字。 */
    private List<ChannelRow> channels(Map<UUID, String> teamNames) {
        if (teamNames.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("""
                SELECT id, name, team_id, is_default, is_private FROM conversations
                 WHERE team_id IN (:teams) AND type = 'channel' AND parent_id IS NULL AND NOT workgroup
                   AND (is_default OR is_private)
                 ORDER BY is_default DESC, lower(name), id
                """)
            .param("teams", teamNames.keySet())
            .query((rs, n) -> new ChannelRow(rs.getObject("id", UUID.class), rs.getString("name"),
                rs.getObject("team_id", UUID.class), rs.getBoolean("is_default"), rs.getBoolean("is_private")))
            .list();
    }

    private static Link link(UUID departmentId, ChannelRow c, Map<UUID, String> teamNames) {
        return new Link(departmentId, c.id(), c.name(), c.teamId(), teamNames.get(c.teamId()), c.isDefault(),
            c.isPrivate());
    }
}
