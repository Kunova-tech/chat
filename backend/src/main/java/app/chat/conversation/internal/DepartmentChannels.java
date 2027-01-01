package app.chat.conversation.internal;

import app.chat.conversation.DailyReports;
import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import app.chat.team.TeamMembership;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 部门频道（V69，表 department_channels）：管理员给部门选一个频道，部门的日报写在那里。
 * 只是记下「这个部门用哪个频道」，不会把任何人加进频道或团队、也不会把人移出去（2026-12-21 用户定的：别乱拉人）；
 * 谁在频道里由频道自己管。能选公司里任何团队的频道本身（话题、工作组不行）。
 * 部门属于账号模块，这里只存连接，部门是不是管理员公司的经 UserDirectory 问。
 * 日报（V70、V71）是连接上的开关和时间：开了的部门，通知模块在每个人的上班日到点提醒部门里、并且在这个频道里的人（DailyReports）；
 * 部门里不在频道里的人收不到，页面上会写有几个。换频道时开关不变，取消连接开关跟着没了。
 */
@Service
class DepartmentChannels implements DailyReports {

    /** 一个部门连着的频道；notInChannel 是部门里（在职的）不在这个频道里、收不到日报提醒的人数。 */
    record Link(UUID departmentId, UUID channelId, String channelName, UUID teamId, String teamName,
                boolean isDefault, boolean isPrivate, boolean dailyReport, String dailyReportAt, int notInChannel) {
    }

    /** 能选的频道：公司里每个团队的频道（不含话题、工作组）。 */
    record Option(UUID channelId, String name, UUID teamId, String teamName, boolean isDefault, boolean isPrivate) {
    }

    record Overview(List<Link> links, List<Option> options) {
    }

    private record ChannelRow(UUID id, String name, UUID teamId, boolean isDefault, boolean isPrivate) {
    }

    private final JdbcClient jdbc;
    private final UserDirectory users;
    private final TeamMembership teams;

    DepartmentChannels(JdbcClient jdbc, UserDirectory users, TeamMembership teams) {
        this.jdbc = jdbc;
        this.users = users;
        this.teams = teams;
    }

    /** 管理后台「部门」页：哪个部门连着哪个频道，和能选的频道。 */
    Overview overview(UUID adminId) {
        var teamNames = teams.companyTeams(requireAdmin(adminId));
        var channels = channels(teamNames);
        var byId = new java.util.HashMap<UUID, ChannelRow>();
        channels.forEach(c -> byId.put(c.id(), c));
        var links = new ArrayList<Link>();
        if (!byId.isEmpty()) {
            jdbc.sql("""
                    SELECT department_id, channel_id, daily_report, daily_report_at FROM department_channels
                     WHERE channel_id IN (:ids)
                    """)
                .param("ids", byId.keySet())
                .query((rs, n) -> link(rs.getObject(1, UUID.class), byId.get(rs.getObject(2, UUID.class)), teamNames,
                    new Daily(rs.getBoolean(3), rs.getObject(4, LocalTime.class))))
                .list()
                .forEach(links::add);
        }
        var options = channels.stream()
            .map(c -> new Option(c.id(), c.name(), c.teamId(), teamNames.get(c.teamId()), c.isDefault(), c.isPrivate()))
            .toList();
        return new Overview(links, options);
    }

    /**
     * 给部门选频道（channelId 为 null 是取消），不动频道里的人。部门不是本公司的 404 department_not_found；
     * 频道不是本公司的、是话题或工作组 404 channel_not_found。返回现在的连接（取消是 null）。
     */
    @Transactional
    Link link(UUID adminId, UUID departmentId, UUID channelId) {
        var companyId = requireAdmin(adminId);
        if (!users.departmentCompany(departmentId).map(companyId::equals).orElse(false)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "department_not_found", "No such department in this company");
        }
        if (channelId == null) {
            jdbc.sql("DELETE FROM department_channels WHERE department_id = :d").param("d", departmentId).update();
            return null;
        }
        var teamNames = teams.companyTeams(companyId);
        var channel = channel(channelId).filter(c -> teamNames.containsKey(c.teamId()))
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "channel_not_found", "No such channel in this company"));
        jdbc.sql("""
                INSERT INTO department_channels (department_id, channel_id, linked_by) VALUES (:d, :c, :by)
                ON CONFLICT (department_id) DO UPDATE SET channel_id = :c, linked_by = :by, linked_at = now()
                """)
            .param("d", departmentId).param("c", channelId).param("by", adminId).update();
        return link(departmentId, channel, teamNames, daily(departmentId));
    }

    /**
     * 开关日报、改提醒时间（at 是 "HH:mm"，null 是不改）。部门没连频道 409 no_department_channel（日报写在部门频道里），
     * 时间不对 400 invalid_time。返回现在的连接。
     */
    @Transactional
    Link dailyReport(UUID adminId, UUID departmentId, boolean on, String at) {
        LocalTime time = null;
        if (at != null) {
            try {
                time = LocalTime.parse(at, HH_MM);
            } catch (DateTimeParseException e) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_time", "Time must be HH:mm");
            }
        }
        var companyId = requireAdmin(adminId);
        if (!users.departmentCompany(departmentId).map(companyId::equals).orElse(false)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "department_not_found", "No such department in this company");
        }
        var channel = channelOf(departmentId).orElseThrow(() -> new ApiException(HttpStatus.CONFLICT,
            "no_department_channel", "Link a department channel first"));
        jdbc.sql("""
                UPDATE department_channels SET daily_report = :on, daily_report_at = coalesce(:at, daily_report_at)
                 WHERE department_id = :d
                """)
            .param("on", on).param("at", time).param("d", departmentId).update();
        return link(departmentId, channel, teams.companyTeams(companyId), daily(departmentId));
    }

    @Override
    public List<Recipient> recipients() {
        var rows = jdbc.sql("""
                SELECT dc.department_id, c.id, c.team_id, c.name, dc.daily_report_at FROM department_channels dc
                  JOIN conversations c ON c.id = dc.channel_id
                 WHERE dc.daily_report
                 ORDER BY lower(c.name), c.id
                """)
            .query((rs, n) -> new Object[] {rs.getObject(1, UUID.class), new Recipient(null, rs.getObject(2, UUID.class),
                rs.getObject(3, UUID.class), rs.getString(4), rs.getObject(5, LocalTime.class))})
            .list();
        var result = new ArrayList<Recipient>();
        for (var row : rows) {
            var channel = (Recipient) row[1];
            var members = users.departmentMembers((UUID) row[0]);
            if (members.isEmpty()) {
                continue;
            }
            var inChannel = jdbc.sql("SELECT user_id FROM conversation_members WHERE conversation_id = :c AND user_id IN (:u)")
                .param("c", channel.channelId()).param("u", members).query(UUID.class).set();
            members.stream().filter(inChannel::contains).forEach(userId ->
                result.add(new Recipient(userId, channel.channelId(), channel.teamId(), channel.channelName(), channel.at())));
        }
        return result;
    }

    /** 日报开没开、几点提醒。 */
    private record Daily(boolean on, LocalTime at) {
    }

    private static final DateTimeFormatter HH_MM = DateTimeFormatter.ofPattern("HH:mm");

    private Daily daily(UUID departmentId) {
        return jdbc.sql("SELECT daily_report, daily_report_at FROM department_channels WHERE department_id = :d")
            .param("d", departmentId)
            .query((rs, n) -> new Daily(rs.getBoolean(1), rs.getObject(2, LocalTime.class)))
            .optional().orElse(new Daily(false, LocalTime.of(17, 30)));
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
                 ORDER BY is_default DESC, lower(name), id
                """)
            .param("teams", teamNames.keySet())
            .query((rs, n) -> new ChannelRow(rs.getObject("id", UUID.class), rs.getString("name"),
                rs.getObject("team_id", UUID.class), rs.getBoolean("is_default"), rs.getBoolean("is_private")))
            .list();
    }

    private Link link(UUID departmentId, ChannelRow c, Map<UUID, String> teamNames, Daily daily) {
        return new Link(departmentId, c.id(), c.name(), c.teamId(), teamNames.get(c.teamId()), c.isDefault(),
            c.isPrivate(), daily.on(), daily.at().format(HH_MM), notInChannel(departmentId, c.id()));
    }

    /** 部门里在职、但不在这个频道里的人数（收不到日报提醒）。 */
    private int notInChannel(UUID departmentId, UUID channelId) {
        var members = users.departmentMembers(departmentId);
        if (members.isEmpty()) {
            return 0;
        }
        var inChannel = jdbc.sql("SELECT count(*) FROM conversation_members WHERE conversation_id = :c AND user_id IN (:u)")
            .param("c", channelId).param("u", members).query(Integer.class).single();
        return members.size() - inChannel;
    }
}
