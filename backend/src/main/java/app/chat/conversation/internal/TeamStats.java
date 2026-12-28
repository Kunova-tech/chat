package app.chat.conversation.internal;

import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import app.chat.team.TeamMembership;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 管理后台「团队」页的消息部分：最近 7 天每天几条消息、有几个频道、这周几个频道有人说话，都只是数字（不碰消息内容）。
 * 频道列表（名字、每周几条）只有管理员自己在这个团队里时才给，而且只列他在的频道：
 * 不是成员的管理员看不到频道（ADR-0019），只看数字。只有这家公司的管理员能看，别家的团队一律 404。
 */
@Service
class TeamStats {

    /** days 是最近 7 天每天的消息数，最早的在前、今天在最后（按 zone 那个时区分天）；channelList 不在团队里时是 null */
    record Stats(List<Long> days, int channels, int activeChannels, List<ChannelStat> channelList) {
    }

    /** parentName 是工作组所在的频道；members 是频道里几个人；weekMessages 是最近 7 天几条（含它下面的话题，工作组自己算） */
    record ChannelStat(UUID id, String name, String parentName, boolean workgroup, boolean isDefault,
                       boolean isPrivate, int members, long weekMessages, UUID createdBy, Instant createdAt) {
    }

    private final JdbcClient jdbc;
    private final UserDirectory users;
    private final TeamMembership teams;
    private final Clock clock;

    TeamStats(JdbcClient jdbc, UserDirectory users, TeamMembership teams, Clock clock) {
        this.jdbc = jdbc;
        this.users = users;
        this.teams = teams;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    Stats stats(UUID adminId, UUID teamId, String zoneName) {
        if (!users.isAdmin(adminId)) {
            throw ApiException.forbidden();
        }
        var admin = users.find(adminId).orElseThrow(ApiException::forbidden);
        if (!teams.companyTeams(admin.companyId()).containsKey(teamId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "team_not_found", "Team not found");
        }
        var zone = zoneOf(zoneName);
        var today = LocalDate.now(clock.withZone(zone));
        var first = today.minusDays(6);
        var since = first.atStartOfDay(zone).toInstant();
        var weekAgo = clock.instant().minus(Duration.ofDays(7));

        var perDay = new HashMap<LocalDate, Long>();
        jdbc.sql("""
                SELECT (m.created_at AT TIME ZONE :zone)::date AS day, count(*) AS n
                FROM messages m JOIN conversations c ON c.id = m.conversation_id
                WHERE c.team_id = :team AND c.type = 'channel' AND m.deleted_at IS NULL AND m.system_event IS NULL
                  AND m.created_at >= :since
                GROUP BY 1
                """)
            .param("zone", zone.getId()).param("team", teamId).param("since", OffsetDateTime.ofInstant(since, ZoneOffset.UTC))
            .query((rs, i) -> perDay.put(rs.getObject("day", LocalDate.class), rs.getLong("n")))
            .list();
        var days = new ArrayList<Long>();
        for (int i = 0; i < 7; i++) {
            days.add(perDay.getOrDefault(first.plusDays(i), 0L));
        }

        int channels = jdbc.sql("""
                SELECT count(*) FROM conversations WHERE team_id = :team AND type = 'channel' AND parent_id IS NULL
                """).param("team", teamId).query(Integer.class).single();
        // 话题、工作组里有人说话也算它所在的频道
        int active = jdbc.sql("""
                SELECT count(DISTINCT coalesce(p.parent_id, c.parent_id, c.id))
                FROM messages m JOIN conversations c ON c.id = m.conversation_id
                LEFT JOIN conversations p ON p.id = c.parent_id
                WHERE c.team_id = :team AND c.type = 'channel' AND m.deleted_at IS NULL AND m.system_event IS NULL
                  AND m.created_at >= :since
                """).param("team", teamId).param("since", OffsetDateTime.ofInstant(weekAgo, ZoneOffset.UTC))
            .query(Integer.class).single();

        List<ChannelStat> list = null;
        if (teams.roleOf(teamId, adminId).isPresent()) {
            list = jdbc.sql("""
                    SELECT c.id, c.name, p.name AS parent_name, c.workgroup, c.is_default, c.is_private, c.created_by,
                           c.created_at,
                           (SELECT count(*) FROM conversation_members x WHERE x.conversation_id = c.id) AS members,
                           -- 频道自己的加上它下面话题、子话题里的（工作组和它的子话题单独一行，不算进来）
                           (SELECT count(*) FROM messages m JOIN conversations mc ON mc.id = m.conversation_id
                            LEFT JOIN conversations mp ON mp.id = mc.parent_id
                            WHERE (mc.id = c.id OR (mc.parent_id = c.id AND NOT mc.workgroup)
                                   OR (mp.parent_id = c.id AND NOT mp.workgroup))
                              AND m.deleted_at IS NULL AND m.system_event IS NULL AND m.created_at >= :since) AS week
                    FROM conversations c
                    JOIN conversation_members me ON me.conversation_id = c.id AND me.user_id = :viewer
                    LEFT JOIN conversations p ON p.id = c.parent_id
                    WHERE c.team_id = :team AND c.type = 'channel' AND (c.parent_id IS NULL OR c.workgroup)
                    ORDER BY c.is_default DESC, week DESC, lower(c.name)
                    """)
                .param("team", teamId).param("viewer", adminId)
                .param("since", OffsetDateTime.ofInstant(weekAgo, ZoneOffset.UTC))
                .query((rs, i) -> new ChannelStat(rs.getObject("id", UUID.class), rs.getString("name"),
                    rs.getString("parent_name"), rs.getBoolean("workgroup"), rs.getBoolean("is_default"),
                    rs.getBoolean("is_private"), rs.getInt("members"), rs.getLong("week"),
                    rs.getObject("created_by", UUID.class), rs.getObject("created_at", OffsetDateTime.class).toInstant()))
                .list();
        }
        return new Stats(List.copyOf(days), channels, active, list);
    }

    private static ZoneId zoneOf(String name) {
        if (name == null || name.isBlank()) {
            return ZoneId.of("UTC");
        }
        try {
            return ZoneId.of(name);
        } catch (DateTimeException e) {
            return ZoneId.of("UTC");
        }
    }
}
