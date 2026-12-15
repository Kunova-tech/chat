package app.chat.team.internal;

import app.chat.team.Role;
import app.chat.team.TeamMembership;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class TeamRepository implements TeamMembership {

    /**
     * role 是「查的这个人」在团队里的角色；他不是成员（比如管理员在管别人的团队）时为 null。
     * companyId 是团队属于的公司（建团队的管理员的公司），别的公司的管理员看不到、管不了它。
     */
    record TeamRow(UUID id, String name, Role role, int memberCount, UUID companyId) {
    }

    record MemberRow(UUID userId, Role role, Instant joinedAt) {
    }

    private static final String TEAM_SELECT = """
        SELECT t.id, t.name, m.role, t.company_id,
               (SELECT count(*) FROM team_members c WHERE c.team_id = t.id) AS member_count
        FROM teams t LEFT JOIN team_members m ON m.team_id = t.id AND m.user_id = :user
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
        return jdbc.sql("SELECT user_id FROM team_members WHERE team_id = :team ORDER BY joined_at")
            .param("team", teamId).query(UUID.class).list();
    }

    @Override
    public Map<UUID, String> names(java.util.Collection<UUID> teamIds) {
        var result = new HashMap<UUID, String>();
        if (!teamIds.isEmpty()) {
            jdbc.sql("SELECT id, name FROM teams WHERE id IN (:ids)").param("ids", teamIds)
                .query(rs -> {
                    result.put(rs.getObject("id", UUID.class), rs.getString("name"));
                });
        }
        return result;
    }

    @Override
    public Map<UUID, String> companyTeams(UUID companyId) {
        var result = new java.util.LinkedHashMap<UUID, String>();
        jdbc.sql("SELECT id, name FROM teams WHERE company_id = :company ORDER BY lower(name), created_at")
            .param("company", companyId)
            .query(rs -> {
                result.put(rs.getObject("id", UUID.class), rs.getString("name"));
            });
        return result;
    }

    @Override
    public java.util.Set<UUID> teamIdsOf(UUID userId) {
        return new java.util.HashSet<>(jdbc.sql("SELECT team_id FROM team_members WHERE user_id = :user")
            .param("user", userId).query(UUID.class).list());
    }

    /** 我所在的团队。 */
    List<TeamRow> findForUser(UUID userId) {
        return jdbc.sql(TEAM_SELECT + " WHERE m.user_id IS NOT NULL ORDER BY m.list_position NULLS LAST, m.joined_at")
            .param("user", userId)
            .query(TeamRepository::mapTeam)
            .list();
    }

    /** ids 里我是成员的团队有几个（用来检查拖着排的顺序里没有别人的团队）。 */
    int countMine(UUID userId, java.util.Collection<UUID> ids) {
        return jdbc.sql("SELECT count(*) FROM team_members WHERE user_id = :user AND team_id IN (:ids)")
            .param("user", userId).param("ids", ids).query(Integer.class).single();
    }

    /** 我拖着排好的团队顺序：ids 按给的先后编号，没写到的团队清空、排在后面。 */
    void setOrder(UUID userId, List<UUID> ids) {
        jdbc.sql("UPDATE team_members SET list_position = NULL WHERE user_id = :user")
            .param("user", userId).update();
        for (int i = 0; i < ids.size(); i++) {
            jdbc.sql("UPDATE team_members SET list_position = :pos WHERE user_id = :user AND team_id = :team")
                .param("pos", i).param("user", userId).param("team", ids.get(i)).update();
        }
    }

    /** 团队存在就返回，不管 userId 是不是成员（不是成员时 role 为 null）；不存在返回空。 */
    Optional<TeamRow> find(UUID teamId, UUID userId) {
        return jdbc.sql(TEAM_SELECT + " WHERE t.id = :team")
            .param("user", userId)
            .param("team", teamId)
            .query(TeamRepository::mapTeam)
            .optional();
    }

    /** 公司的所有团队（管理员用），按名字排。role 一律为 null。 */
    List<TeamRow> findAll(UUID companyId) {
        return jdbc.sql(TEAM_SELECT + " WHERE t.company_id = :company ORDER BY lower(t.name), t.created_at")
            .param("user", new UUID(0, 0))
            .param("company", companyId)
            .query(TeamRepository::mapTeam)
            .list();
    }

    /** 公司里每个团队的负责人（团队 id -> 负责人 id，按入队先后）。 */
    Map<UUID, List<UUID>> leaders(UUID companyId) {
        var result = new HashMap<UUID, List<UUID>>();
        jdbc.sql("""
                SELECT m.team_id, m.user_id FROM team_members m JOIN teams t ON t.id = m.team_id
                WHERE m.role = 'admin' AND t.company_id = :company ORDER BY m.joined_at
                """)
            .param("company", companyId)
            .query(rs -> {
                result.computeIfAbsent(rs.getObject(1, UUID.class), k -> new java.util.ArrayList<>())
                    .add(rs.getObject(2, UUID.class));
            });
        return result;
    }

    /** 团队属于建团队的管理员的公司。 */
    UUID create(String name, UUID createdBy, UUID companyId) {
        var id = UUID.randomUUID();
        jdbc.sql("INSERT INTO teams (id, name, created_by, company_id) VALUES (:id, :name, :user, :company)")
            .param("id", id).param("name", name).param("user", createdBy).param("company", companyId).update();
        return id;
    }

    /**
     * 公司里有没有别的团队用这个名字（去首尾空格、不分大小写）。exceptTeamId 是正在改名的团队，可以为空。
     * 不同公司的团队可以重名。
     */
    boolean nameTaken(UUID companyId, String name, UUID exceptTeamId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM teams
                                WHERE company_id = :company AND lower(trim(name)) = lower(trim(:name)) AND id <> :except)
                """)
            .param("company", companyId)
            .param("name", name).param("except", exceptTeamId == null ? new UUID(0, 0) : exceptTeamId)
            .query(Boolean.class).single();
    }

    void rename(UUID teamId, String name) {
        jdbc.sql("UPDATE teams SET name = :name, updated_at = now() WHERE id = :team")
            .param("team", teamId).param("name", name).update();
    }

    /** 锁住团队这一行，加人、移人、改角色、删除时串行执行。 */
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

    void setRole(UUID teamId, UUID userId, Role role) {
        jdbc.sql("UPDATE team_members SET role = :role WHERE team_id = :team AND user_id = :user")
            .param("team", teamId).param("user", userId).param("role", role.value()).update();
    }

    /** 团队的频道、消息、附件记录等都跟着删（外键 ON DELETE CASCADE） */
    void delete(UUID teamId) {
        jdbc.sql("DELETE FROM teams WHERE id = :team").param("team", teamId).update();
    }

    void removeMember(UUID teamId, UUID userId) {
        jdbc.sql("DELETE FROM team_members WHERE team_id = :team AND user_id = :user")
            .param("team", teamId).param("user", userId).update();
    }

    private static TeamRow mapTeam(ResultSet rs, int row) throws SQLException {
        var role = rs.getString("role");
        return new TeamRow(
            rs.getObject("id", UUID.class),
            rs.getString("name"),
            role == null ? null : Role.parse(role),
            rs.getInt("member_count"),
            rs.getObject("company_id", UUID.class));
    }
}
