package app.chat.identity.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class UserRepository {

    private static final String COLUMNS = """
        id, company_id, email, email_verified_at, password_hash, display_name, locale, theme, username, status,
        company_role, platform_admin, must_change_password, temp_password_expires_at, last_sign_in_at, created_at,
        avatar_key
        """;

    private final JdbcClient jdbc;

    UserRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Optional<UserRow> findById(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM users WHERE id = :id")
            .param("id", id)
            .query(UserRepository::map)
            .optional();
    }

    List<UserRow> findAll(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("SELECT " + COLUMNS + " FROM users WHERE id IN (:ids)")
            .param("ids", ids)
            .query(UserRepository::map)
            .list();
    }

    /** 这个账号能用、公司也没停用（每个已登录的请求都查一次，见 ActiveAccountCheck）。 */
    boolean isActive(UUID id) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM users u JOIN companies c ON c.id = u.company_id
                                WHERE u.id = :id AND u.status = 'active' AND c.disabled_at IS NULL)
                """)
            .param("id", id)
            .query(Boolean.class)
            .single();
    }

    /** 这些人里账号能用、公司也没停用的。 */
    Set<UUID> activeAmong(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return Set.of();
        }
        return Set.copyOf(jdbc.sql("""
                SELECT u.id FROM users u JOIN companies c ON c.id = u.company_id
                WHERE u.id IN (:ids) AND u.status = 'active' AND c.disabled_at IS NULL
                """)
            .param("ids", ids)
            .query(UUID.class)
            .list());
    }

    /** 按公司里的用户名找（hms@kunzz 里的 hms），不管状态。 */
    Optional<UserRow> findByUsername(UUID companyId, String username) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM users WHERE company_id = :company AND username = :username")
            .param("company", companyId)
            .param("username", username)
            .query(UserRepository::map)
            .optional();
    }

    /**
     * 还没有用户名、能用、设了密码的老账号，用邮箱登录和找回密码时用。
     * 老账号只在 kunzz 里（新账号批准时一定给用户名），同公司邮箱唯一，所以最多一行。
     * 邮箱在不同公司可以重复（谁都能拿别人的邮箱去别家申请），不能不限公司地按邮箱找。
     */
    Optional<UserRow> findLegacyByEmail(String email) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM users
                WHERE email = :email AND username IS NULL AND status = 'active' AND password_hash IS NOT NULL
                  AND company_id = (SELECT id FROM companies WHERE code = :kunzz)
                """)
            .param("email", email)
            .param("kunzz", CompanyRepository.KUNZZ)
            .query(UserRepository::map)
            .optional();
    }

    /** 公司里用这个邮箱的账号或申请（被拒的不算，同公司最多一个）。 */
    Optional<UserRow> findInCompanyByEmail(UUID companyId, String email) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM users WHERE company_id = :company AND email = :email AND status <> 'rejected'
                """)
            .param("company", companyId)
            .param("email", email)
            .query(UserRepository::map)
            .optional();
    }

    /** 公司里这些状态的账号，先建的在前。 */
    List<UserRow> findByCompany(UUID companyId, Collection<AccountStatus> statuses) {
        if (statuses.isEmpty()) {
            return List.of();
        }
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM users WHERE company_id = :company AND status IN (:statuses) ORDER BY created_at, id
                """)
            .param("company", companyId)
            .param("statuses", statuses.stream().map(Enum::name).toList())
            .query(UserRepository::map)
            .list();
    }

    /** 公司里的超级管理员（能用的和停用的），先建的在前。平台后台用。 */
    List<UserRow> findSuperadmins(UUID companyId) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM users
                WHERE company_id = :company AND company_role = 'superadmin' AND status IN ('active', 'disabled')
                ORDER BY created_at, id
                """)
            .param("company", companyId)
            .query(UserRepository::map)
            .list();
    }

    /**
     * 平台后台选人（把已有员工设成超级管理员）：公司里能用的、还不是超级管理员的员工，
     * 真名或用户名里包含 q（不分大小写，q 为空就不过滤），按真名排，最多 limit 个。
     */
    List<UserRow> searchPlainEmployees(UUID companyId, String q, int limit) {
        // q 里的 % _ \ 当普通字（ILIKE 默认用反斜杠转义）
        var pattern = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM users
                WHERE company_id = :company AND status = 'active' AND company_role IS NULL
                  AND (display_name ILIKE :pattern OR username ILIKE :pattern)
                ORDER BY display_name, id
                LIMIT :limit
                """)
            .param("company", companyId)
            .param("pattern", pattern)
            .param("limit", limit)
            .query(UserRepository::map)
            .list();
    }

    /** 公司里有没有能用的平台管理员（停用公司前查：不能把平台管理员关在外面）。 */
    boolean hasActivePlatformAdmin(UUID companyId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM users WHERE company_id = :company AND platform_admin AND status = 'active')
                """)
            .param("company", companyId)
            .query(Boolean.class)
            .single();
    }

    /** 公司里有没有能用的超级管理员或平台管理员（启动时决定要不要建第一个平台管理员）。 */
    boolean hasActiveAdmin(UUID companyId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM users
                                WHERE company_id = :company AND status = 'active'
                                  AND (company_role = 'superadmin' OR platform_admin))
                """)
            .param("company", companyId)
            .query(Boolean.class)
            .single();
    }

    /** 公司里所有员工（能用的和停用的）的 id：停用公司时挨个退出他们的设备。 */
    List<UUID> employeeIds(UUID companyId) {
        return jdbc.sql("SELECT id FROM users WHERE company_id = :company AND status IN ('active', 'disabled')")
            .param("company", companyId)
            .query(UUID.class)
            .list();
    }

    /** 公司里的一个超级管理员（能用的或停用的），锁住这一行直到事务结束。平台后台改邮箱、重发临时密码前先锁。 */
    Optional<UserRow> lockSuperadmin(UUID companyId, UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM users
                WHERE id = :id AND company_id = :company AND company_role = 'superadmin'
                  AND status IN ('active', 'disabled')
                FOR UPDATE
                """)
            .param("id", id)
            .param("company", companyId)
            .query(UserRepository::map)
            .optional();
    }

    /** 新人的申请：等审核，没有密码和用户名。 */
    UUID insertApplicant(UUID companyId, String email, String displayName, String locale) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, company_id, email, display_name, locale, status)
                VALUES (:id, :company, :email, :name, :locale, 'pending')
                """)
            .param("id", id)
            .param("company", companyId)
            .param("email", email)
            .param("name", displayName)
            .param("locale", locale)
            .update();
        return id;
    }

    /** 不用审核直接能用的账号（比如平台管理员给公司建的超级管理员）。邮件发到这个邮箱，当作已验证。 */
    UUID insertActive(UUID companyId, String email, String displayName, String locale, String username,
                      String passwordHash, boolean mustChange, Instant tempExpires, String companyRole) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, company_id, email, email_verified_at, display_name, locale, username, password_hash,
                                   status, must_change_password, temp_password_expires_at, company_role)
                VALUES (:id, :company, :email, now(), :name, :locale, :username, :hash,
                        'active', :mustChange, :expires, :role)
                """)
            .param("id", id)
            .param("company", companyId)
            .param("email", email)
            .param("name", displayName)
            .param("locale", locale)
            .param("username", username)
            .param("hash", passwordHash)
            .param("mustChange", mustChange)
            .param("expires", timestamp(tempExpires))
            .param("role", companyRole)
            .update();
        return id;
    }

    /**
     * 公司里一条等审核的申请，锁住这一行直到事务结束（批准、拒绝、修改都先锁）。
     * 同时来的第二个请求要等第一个提交，那时这行已经不是 pending，就拿不到了。
     */
    Optional<UserRow> lockPending(UUID companyId, UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM users WHERE id = :id AND company_id = :company AND status = 'pending' FOR UPDATE
                """)
            .param("id", id)
            .param("company", companyId)
            .query(UserRepository::map)
            .optional();
    }

    /**
     * 公司里的一个员工（能用的或停用的，不含等审核和被拒的），锁住这一行直到事务结束。
     * 管理后台改员工都先锁，同时来的两个操作一个一个做。
     */
    Optional<UserRow> lockEmployee(UUID companyId, UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM users WHERE id = :id AND company_id = :company AND status IN ('active', 'disabled') FOR UPDATE
                """)
            .param("id", id)
            .param("company", companyId)
            .query(UserRepository::map)
            .optional();
    }

    /**
     * 锁住公司里所有能用的超级管理员，返回他们的 id。停用员工、指定或取消超级管理员前先调（在锁员工那一行之前，
     * 大家按同样的顺序加锁才不会互相卡死）：两个超级管理员同时取消对方时，后一个要等前一个提交，
     * 那时他自己已经不在名单里了，就不会一个都不剩。
     */
    List<UUID> lockActiveSuperadmins(UUID companyId) {
        return jdbc.sql("""
                SELECT id FROM users
                WHERE company_id = :company AND company_role = 'superadmin' AND status = 'active'
                ORDER BY id FOR UPDATE
                """)
            .param("company", companyId)
            .query(UUID.class)
            .list();
    }

    /**
     * 批准申请：账号能用、给用户名，邮件发到这个邮箱所以当作已验证。
     * 临时密码另外用 TempPasswords.issue 发（同一个事务里）。
     */
    void activate(UUID id, String username) {
        jdbc.sql("""
                UPDATE users SET status = 'active', username = :username,
                    email_verified_at = coalesce(email_verified_at, now()), updated_at = now()
                WHERE id = :id
                """)
            .param("id", id)
            .param("username", username)
            .update();
    }

    void setStatus(UUID id, AccountStatus status) {
        jdbc.sql("UPDATE users SET status = :status, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("status", status.name())
            .update();
    }

    /** 重发临时密码：旧密码作废，回到必须改密码。 */
    void setTempPassword(UUID id, String passwordHash, Instant expires) {
        jdbc.sql("""
                UPDATE users SET password_hash = :hash, must_change_password = true, temp_password_expires_at = :expires,
                    updated_at = now()
                WHERE id = :id
                """)
            .param("id", id)
            .param("hash", passwordHash)
            .param("expires", timestamp(expires))
            .update();
    }

    /** 设自己选的密码（第一次登录改密码、用重设链接）：不再要求改密码，临时密码的过期时间清掉。 */
    void setOwnPassword(UUID id, String passwordHash) {
        jdbc.sql("""
                UPDATE users SET password_hash = :hash, must_change_password = false, temp_password_expires_at = NULL,
                    updated_at = now()
                WHERE id = :id
                """)
            .param("id", id)
            .param("hash", passwordHash)
            .update();
    }

    /**
     * 第一次登录后把临时密码换成自己的：和 setOwnPassword 一样，但只在还要求改密码时才改。
     * 同时来两个请求时只有一个改得成，返回 false 表示已经改过了。
     */
    boolean replaceTempPassword(UUID id, String passwordHash) {
        return jdbc.sql("""
                UPDATE users SET password_hash = :hash, must_change_password = false, temp_password_expires_at = NULL,
                    updated_at = now()
                WHERE id = :id AND must_change_password
                """)
            .param("id", id)
            .param("hash", passwordHash)
            .update() == 1;
    }

    void setUsername(UUID id, String username) {
        jdbc.sql("UPDATE users SET username = :username, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("username", username)
            .update();
    }

    /** role 为空表示普通员工，或者 superadmin。 */
    void setCompanyRole(UUID id, String role) {
        jdbc.sql("UPDATE users SET company_role = :role, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("role", role)
            .update();
    }

    void setPlatformAdmin(UUID id, boolean on) {
        jdbc.sql("UPDATE users SET platform_admin = :on, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("on", on)
            .update();
    }

    /** 批准前改申请人的真名和邮箱。 */
    void updateApplicant(UUID id, String displayName, String email) {
        jdbc.sql("UPDATE users SET display_name = :name, email = :email, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("name", displayName)
            .param("email", email)
            .update();
    }

    /** 平台管理员改超级管理员的邮箱（填错了、收不到邮件）。 */
    void setEmail(UUID id, String email) {
        jdbc.sql("UPDATE users SET email = :email, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("email", email)
            .update();
    }

    /** 超级管理员改真名。 */
    void rename(UUID id, String displayName) {
        jdbc.sql("UPDATE users SET display_name = :name, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("name", displayName)
            .update();
    }

    /**
     * 换头像文件名（key 为空就是删掉照片），返回原来的（没有就是空）。要在事务里调：先锁住这一行，
     * 同时换两次时后一个要等前一个提交，拿到的「原来的」就是前一个刚存的，旧文件不会漏删。
     */
    String setAvatarKey(UUID id, String key) {
        var old = jdbc.sql("SELECT avatar_key FROM users WHERE id = :id FOR UPDATE")
            .param("id", id)
            .query((rs, row) -> rs.getString(1))
            .list();
        jdbc.sql("UPDATE users SET avatar_key = :key, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("key", key)
            .update();
        return old.isEmpty() ? null : old.getFirst();
    }

    /** 记下最后登录时间。不算改资料，不动 updated_at。 */
    void touchSignIn(UUID id) {
        jdbc.sql("UPDATE users SET last_sign_in_at = now() WHERE id = :id")
            .param("id", id)
            .update();
    }

    /** 公司里有没有人用了这个用户名（任何状态都算）。 */
    boolean usernameTaken(UUID companyId, String username) {
        return jdbc.sql("SELECT count(*) FROM users WHERE company_id = :company AND username = :username")
            .param("company", companyId)
            .param("username", username)
            .query(Long.class)
            .single() > 0;
    }

    /** 公司里能用的超级管理员有几个（不能取消最后一个）。 */
    int countSuperadmins(UUID companyId) {
        return jdbc.sql("""
                SELECT count(*) FROM users
                WHERE company_id = :company AND company_role = 'superadmin' AND status = 'active'
                """)
            .param("company", companyId)
            .query(Integer.class)
            .single();
    }

    void updatePassword(UUID id, String passwordHash) {
        jdbc.sql("UPDATE users SET password_hash = :hash, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("hash", passwordHash)
            .update();
    }

    /** 自己能改的设置：语言和深浅色（名字只有超级管理员能改，见 rename）。 */
    void updatePreferences(UUID id, String locale, String theme) {
        jdbc.sql("UPDATE users SET locale = :locale, theme = :theme, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("locale", locale)
            .param("theme", theme)
            .update();
    }

    private static OffsetDateTime timestamp(Instant instant) {
        return instant == null ? null : instant.atOffset(ZoneOffset.UTC);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static UserRow map(ResultSet rs, int row) throws SQLException {
        return new UserRow(
            rs.getObject("id", UUID.class),
            rs.getObject("company_id", UUID.class),
            rs.getString("email"),
            instant(rs, "email_verified_at"),
            rs.getString("password_hash"),
            rs.getString("display_name"),
            rs.getString("locale"),
            rs.getString("theme"),
            rs.getString("username"),
            AccountStatus.valueOf(rs.getString("status")),
            rs.getString("company_role"),
            rs.getBoolean("platform_admin"),
            rs.getBoolean("must_change_password"),
            instant(rs, "temp_password_expires_at"),
            instant(rs, "last_sign_in_at"),
            instant(rs, "created_at"),
            rs.getString("avatar_key"));
    }
}
