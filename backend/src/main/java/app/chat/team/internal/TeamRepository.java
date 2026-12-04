package app.chat.team.internal;

import app.chat.team.Role;
import app.chat.team.TeamMembership;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class TeamRepository implements TeamMembership {

    record TeamRow(UUID id, String name, Role role, int memberCount) {
    }

    record MemberRow(UUID userId, Role role, Instant joinedAt) {
    }

    private static final String TEAM_SELECT = """
        SELECT t.id, t.name, m.role,
               (SELECT count(*) FROM team_members c WHERE c.team_id = t.id) AS member_count
        FROM teams t JOIN team_members m ON m.team_id = t.id AND m.user_id = :user
        """;

    private final JdbcClient jdbc;

    TeamRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<Role> roleOf(UUID teamId, UUID userId) {
        return jdbc.sql("SELECT role FROM team_members WHERE team_id = :team AND user_id = :user")
            .param("team", teamId)
            .param("user", userId)
            .query((rs, i) -> Role.parse(rs.getString(1)))
            .optional();
    }

    @Override
    public List<UUID> memberIds(UUID teamId) {
        return jdbc.sql("SELECT user_id FROM team_members WHERE team_id = :team")
            .param("team", teamId).query(UUID.class).list();
    }

    @Override
    public Set<UUID> teammatesOf(UUID userId) {
        return new HashSet<>(jdbc.sql("""
                SELECT DISTINCT o.user_id FROM team_members m
                JOIN team_members o ON o.team_id = m.team_id AND o.user_id <> m.user_id
                WHERE m.user_id = :user
                """)
            .param("user", userId).query(UUID.class).list());
    }

    List<TeamRow> findForUser(UUID userId) {
        return jdbc.sql(TEAM_SELECT + " ORDER BY m.joined_at")
            .param("user", userId)
            .query(TeamRepository::mapTeam)
            .list();
    }

    Optional<TeamRow> findForUser(UUID teamId, UUID userId) {
        return jdbc.sql(TEAM_SELECT + " WHERE t.id = :team")
            .param("user", userId)
            .param("team", teamId)
            .query(TeamRepository::mapTeam)
            .optional();
    }

    Optional<String> findName(UUID teamId) {
        return jdbc.sql("SELECT name FROM teams WHERE id = :team").param("team", teamId).query(String.class).optional();
    }

    Optional<UUID> findCompany(UUID teamId) {
        return jdbc.sql("SELECT company_id FROM teams WHERE id = :team").param("team", teamId)
            .query(UUID.class).optional();
    }

    int memberCount(UUID teamId) {
        return jdbc.sql("SELECT count(*) FROM team_members WHERE team_id = :team")
            .param("team", teamId).query(Integer.class).single();
    }

    /** 团队属于建团队的人的公司。 */
    UUID create(String name, UUID createdBy, UUID companyId) {
        var id = UUID.randomUUID();
        jdbc.sql("INSERT INTO teams (id, name, created_by, company_id) VALUES (:id, :name, :user, :company)")
            .param("id", id).param("name", name).param("user", createdBy).param("company", companyId).update();
        return id;
    }

    void rename(UUID teamId, String name) {
        jdbc.sql("UPDATE teams SET name = :name, updated_at = now() WHERE id = :team")
            .param("team", teamId).param("name", name).update();
    }

    /** 锁住团队这一行，改角色、移除成员时串行执行，避免同时把最后两个管理员都降级。 */
    void lock(UUID teamId) {
        jdbc.sql("SELECT id FROM teams WHERE id = :team FOR UPDATE").param("team", teamId).query(UUID.class).optional();
    }

    /** 已经是成员时什么都不做，返回 false。 */
    boolean addMember(UUID teamId, UUID userId, Role role) {
        return jdbc.sql("""
                INSERT INTO team_members (team_id, user_id, role) VALUES (:team, :user, :role)
                ON CONFLICT (team_id, user_id) DO NOTHING
                """)
            .param("team", teamId).param("user", userId).param("role", role.value())
            .update() == 1;
    }

    List<MemberRow> members(UUID teamId) {
        return jdbc.sql("SELECT user_id, role, joined_at FROM team_members WHERE team_id = :team ORDER BY joined_at")
            .param("team", teamId)
            .query((rs, i) -> new MemberRow(
                rs.getObject("user_id", UUID.class),
                Role.parse(rs.getString("role")),
                rs.getObject("joined_at", OffsetDateTime.class).toInstant()))
            .list();
    }

    int adminCount(UUID teamId) {
        return jdbc.sql("SELECT count(*) FROM team_members WHERE team_id = :team AND role = 'admin'")
            .param("team", teamId).query(Integer.class).single();
    }

    void setRole(UUID teamId, UUID userId, Role role) {
        jdbc.sql("UPDATE team_members SET role = :role WHERE team_id = :team AND user_id = :user")
            .param("team", teamId).param("user", userId).param("role", role.value()).update();
    }

    /** 团队的频道、消息、邀请等都跟着删（外键 ON DELETE CASCADE） */
    void delete(UUID teamId) {
        jdbc.sql("DELETE FROM teams WHERE id = :team").param("team", teamId).update();
    }

    void removeMember(UUID teamId, UUID userId) {
        jdbc.sql("DELETE FROM team_members WHERE team_id = :team AND user_id = :user")
            .param("team", teamId).param("user", userId).update();
    }

    private static TeamRow mapTeam(ResultSet rs, int row) throws SQLException {
        return new TeamRow(
            rs.getObject("id", UUID.class),
            rs.getString("name"),
            Role.parse(rs.getString("role")),
            rs.getInt("member_count"));
    }
}
