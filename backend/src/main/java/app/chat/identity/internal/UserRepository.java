package app.chat.identity.internal;

import app.chat.identity.Department;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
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
        company_role, must_change_password, temp_password_expires_at, last_sign_in_at, created_at,
        avatar_key, department_id, phone, platform_admin, cover_key, wallpaper, wallpaper_key,
        (SELECT d.name_zh FROM departments d WHERE d.id = users.department_id) AS department_zh,
        (SELECT d.name_en FROM departments d WHERE d.id = users.department_id) AS department_en,
        ARRAY(SELECT ARRAY[d.id::text, d.name_zh::text, d.name_en::text]
                FROM user_more_departments m JOIN departments d ON d.id = m.department_id
               WHERE m.user_id = users.id AND m.department_id IS DISTINCT FROM users.department_id
               ORDER BY lower(coalesce(d.name_zh, d.name_en)), d.id) AS more_departments
        """;

    /** 和 :viewer 同一家公司、现在能用的账号（有密码、没停用、公司没停用）。:viewer 自己能不能用不管。 */
    private static final String COLLEAGUES = """
        SELECT u.id FROM users u JOIN companies c ON c.id = u.company_id
        WHERE u.status = 'active' AND c.disabled_at IS NULL AND u.password_hash IS NOT NULL
          AND u.company_id = (SELECT v.company_id FROM users v WHERE v.id = :viewer)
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

    /**
     * 这个账号能用、公司也没停用（每个已登录的请求都查一次，见 ActiveAccountCheck）。
     * 要有密码：上线脚本清掉密码的人，下一个请求就退出。公司被停用了，这家公司的人下一个请求就退出。
     */
    boolean isActive(UUID id) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM users u JOIN companies c ON c.id = u.company_id
                                WHERE u.id = :id AND u.status = 'active' AND c.disabled_at IS NULL
                                  AND u.password_hash IS NOT NULL)
                """)
            .param("id", id)
            .query(Boolean.class)
            .single();
    }

    /** 和 viewer 同公司、现在能用的账号（有密码、没停用）。私聊和小群只能和他们开。 */
    Set<UUID> colleagueIds(UUID viewer) {
        return Set.copyOf(jdbc.sql(COLLEAGUES)
            .param("viewer", viewer)
            .query(UUID.class)
            .list());
    }

    /** ids 里和 viewer 同公司、现在能用的账号。 */
    Set<UUID> colleaguesAmong(UUID viewer, Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return Set.of();
        }
        return Set.copyOf(jdbc.sql(COLLEAGUES + " AND u.id IN (:ids)")
            .param("viewer", viewer)
            .param("ids", ids)
            .query(UUID.class)
            .list());
    }

    /** 和 viewer 同公司、名字或邮箱包含关键字（不分大小写）的在职账号，按名字排。 */
    List<UserRow> searchColleagues(UUID viewer, String query, int limit) {
        var escaped = query.toLowerCase(java.util.Locale.ROOT).replace("\\", "\\\\").replace("%", "\\%")
            .replace("_", "\\_");
        return jdbc.sql("SELECT " + COLUMNS + " FROM users WHERE id IN (" + COLLEAGUES + """
                 )
                   AND (lower(display_name) LIKE :pattern OR lower(email) LIKE :pattern)
                 ORDER BY lower(display_name), id
                 LIMIT :limit
                """)
            .param("viewer", viewer)
            .param("pattern", "%" + escaped + "%")
            .param("limit", limit)
            .query(UserRepository::map)
            .list();
    }

    /** 两个账号是不是同一家公司的（有一个不存在就不是）。 */
    boolean sameCompany(UUID a, UUID b) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM users x JOIN users y ON y.company_id = x.company_id
                                WHERE x.id = :a AND y.id = :b)
                """)
            .param("a", a)
            .param("b", b)
            .query(Boolean.class)
            .single();
    }

    /** 这些人里账号能用、公司也没停用的（发浏览器推送前筛一遍）。 */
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

    /**
     * 用这个邮箱的账号或申请（被拒的不算），不管状态和公司。邮箱全局唯一（V46），所以最多一个。
     * 登录、忘记密码、添加员工查重都按这个找。
     */
    Optional<UserRow> findByEmail(String email) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM users WHERE email = :email AND status <> 'rejected'")
            .param("email", email)
            .query(UserRepository::map)
            .optional();
    }

    /** 有没有能用的超级管理员（账号能用、公司没停用）。启动时决定要不要按 PLATFORM_ADMIN_EMAIL 指定一个。 */
    boolean hasActivePlatformAdmin() {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM users u JOIN companies c ON c.id = u.company_id
                                WHERE u.platform_admin AND u.status = 'active' AND c.disabled_at IS NULL)
                """)
            .query(Boolean.class)
            .single();
    }

    /** 这家公司里有没有能用的超级管理员（有的话不能停用这家公司）。 */
    /** 公司里有没有超级管理员（不管能不能用；已删除的不算）。有的话这家公司不能永久删除。 */
    boolean hasPlatformAdmin(UUID companyId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM users
                                WHERE company_id = :company AND platform_admin AND status <> 'deleted')
                """)
            .param("company", companyId)
            .query(Boolean.class)
            .single();
    }

    /** 公司的所有账号（任何状态，包括已删除的），永久删除公司用。 */
    List<UUID> allIdsOf(UUID companyId) {
        return jdbc.sql("SELECT id FROM users WHERE company_id = :company")
            .param("company", companyId)
            .query(UUID.class)
            .list();
    }

    /** 公司里所有人的头像文件 key（没有头像的不算）。 */
    /** 这家公司所有人的封面照片文件名（删公司时一起删） */
    List<String> coverKeysOf(UUID companyId) {
        return jdbc.sql("SELECT cover_key FROM users WHERE company_id = :company AND cover_key IS NOT NULL")
            .param("company", companyId)
            .query(String.class)
            .list();
    }

    /** 某人现在的封面照片文件名，没有是 null */
    String coverKeyOf(UUID id) {
        return jdbc.sql("SELECT cover_key FROM users WHERE id = :id").param("id", id).query((rs, row) -> rs.getString(1)).optional().orElse(null);
    }

    /** 换封面（null 是删掉），先锁住这一行，返回原来的文件名；和 setAvatarKey 一样 */
    String setCoverKey(UUID id, String key) {
        var old = jdbc.sql("SELECT cover_key FROM users WHERE id = :id FOR UPDATE")
            .param("id", id)
            .query((rs, row) -> rs.getString(1))
            .list();
        jdbc.sql("UPDATE users SET cover_key = :key, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("key", key)
            .update();
        return old.isEmpty() ? null : old.getFirst();
    }

    /** 这家公司所有人的聊天背景图片文件名（删公司时一起删） */
    List<String> wallpaperKeysOf(UUID companyId) {
        return jdbc.sql("SELECT wallpaper_key FROM users WHERE company_id = :company AND wallpaper_key IS NOT NULL")
            .param("company", companyId)
            .query(String.class)
            .list();
    }

    /** 换聊天背景图片并用上；null 是删掉，正用着它就回到没选过。先锁住这一行，返回原来的文件名 */
    String setWallpaperKey(UUID id, String key) {
        var old = jdbc.sql("SELECT wallpaper_key FROM users WHERE id = :id FOR UPDATE")
            .param("id", id)
            .query((rs, row) -> rs.getString(1))
            .list();
        jdbc.sql("""
                UPDATE users SET wallpaper_key = :key, wallpaper = :wallpaper, updated_at = now() WHERE id = :id
                """.replace(":wallpaper", key == null ? "NULLIF(wallpaper, 'photo')" : "'photo'"))
            .param("id", id)
            .param("key", key)
            .update();
        return old.isEmpty() ? null : old.getFirst();
    }

    List<String> avatarKeysOf(UUID companyId) {
        return jdbc.sql("SELECT avatar_key FROM users WHERE company_id = :company AND avatar_key IS NOT NULL")
            .param("company", companyId)
            .query(String.class)
            .list();
    }

    /** 删掉公司的所有账号。登录凭证、团队成员、提醒、通知设置这些跟着级联删掉。 */
    int deleteAllOf(UUID companyId) {
        return jdbc.sql("DELETE FROM users WHERE company_id = :company").param("company", companyId).update();
    }

    boolean hasActivePlatformAdmin(UUID companyId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM users
                                WHERE company_id = :company AND platform_admin AND status = 'active')
                """)
            .param("company", companyId)
            .query(Boolean.class)
            .single();
    }

    void setPlatformAdmin(UUID id, boolean platformAdmin) {
        jdbc.sql("UPDATE users SET platform_admin = :value, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("value", platformAdmin)
            .update();
    }

    /** 公司里的员工（能用的和停用的）的 id。停用公司时挨个退出他们的设备。 */
    List<UUID> employeeIds(UUID companyId) {
        return jdbc.sql("SELECT id FROM users WHERE company_id = :company AND status IN ('active', 'disabled')")
            .param("company", companyId)
            .query(UUID.class)
            .list();
    }

    /** 公司的管理员（能用的和停用的），先建的在前。超级管理员在「公司」页看。 */
    List<UserRow> findAdmins(UUID companyId) {
        return jdbc.sql("SELECT " + COLUMNS + """
                 FROM users WHERE company_id = :company AND company_role = 'superadmin'
                  AND status IN ('active', 'disabled')
                 ORDER BY created_at, id
                """)
            .param("company", companyId)
            .query(UserRepository::map)
            .list();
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

    /** 公司里有没有能用的管理员（active 的 superadmin；启动时决定要不要动第一个管理员，见 AdminBootstrap）。 */
    boolean hasActiveAdmin(UUID companyId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM users
                                WHERE company_id = :company AND status = 'active' AND company_role = 'superadmin')
                """)
            .param("company", companyId)
            .query(Boolean.class)
            .single();
    }

    /**
     * 直接能用的账号（管理员添加的员工、启动时建的第一个管理员、开发用的 admin@chat.test）。邮件发到这个邮箱，当作已验证。
     * 没有用户名（用邮箱登录）；passwordHash 可以为空（之后发临时密码或设密码链接）。
     */
    UUID insertActive(UUID companyId, String email, String displayName, String locale, String passwordHash,
                      String companyRole) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, company_id, email, email_verified_at, display_name, locale, password_hash, status,
                                   company_role)
                VALUES (:id, :company, :email, now(), :name, :locale, :hash, 'active', :role)
                """)
            .param("id", id)
            .param("company", companyId)
            .param("email", email)
            .param("name", displayName)
            .param("locale", locale)
            .param("hash", passwordHash)
            .param("role", companyRole)
            .update();
        return id;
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
     * 锁住公司里所有能用的管理员，返回他们的 id。停用员工、指定或取消管理员前先调（在锁员工那一行之前，
     * 大家按同样的顺序加锁才不会互相卡死）：两个管理员同时取消对方时，后一个要等前一个提交，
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

    void setStatus(UUID id, AccountStatus status) {
        jdbc.sql("UPDATE users SET status = :status, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("status", status.name())
            .update();
    }

    /**
     * 管理员删除员工：状态 deleted，邮箱换成占位地址（原来的可以再用），名字换成 displayName，
     * 清掉密码、管理员身份、头像和资料卡。那一行留着，消息里还引用这个人。
     */
    void markDeleted(UUID id, String displayName) {
        jdbc.sql("""
                UPDATE users SET status = 'deleted', email = :email, display_name = :name, password_hash = NULL,
                    company_role = NULL, platform_admin = false, avatar_key = NULL, cover_key = NULL, wallpaper = NULL, wallpaper_key = NULL, department = NULL, department_id = NULL, job_title = NULL, phone = NULL,
                    updated_at = now()
                WHERE id = :id
                """)
            .param("id", id)
            .param("email", "deleted-" + id + "@deleted.invalid")
            .param("name", displayName)
            .update();
        jdbc.sql("DELETE FROM user_more_departments WHERE user_id = :id").param("id", id).update();
    }

    /** 设自己选的密码（用设密码链接、重设链接、自己改密码）：顺便清掉「必须改密码」和临时密码的过期时间。 */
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

    /** 发临时密码：旧密码作废，回到「必须改密码」，到 expires 过期（TempPasswords.issue）。 */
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

    /**
     * 用临时密码登录以后换成自己的密码。只有还在「必须改密码」时才改（同时来的两个请求只有一个成功），
     * 改了返回真。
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

    /** role 为空表示普通员工，或者 superadmin。 */
    void setCompanyRole(UUID id, String role) {
        jdbc.sql("UPDATE users SET company_role = :role, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("role", role)
            .update();
    }

    /** 管理员改登录邮箱（email 已经是小写去过空格的）。 */
    void setEmail(UUID id, String email) {
        jdbc.sql("UPDATE users SET email = :email, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("email", email)
            .update();
    }

    /** 管理员改真名。 */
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

    /** 公司里能用的管理员有几个（不能取消最后一个）。 */
    int countSuperadmins(UUID companyId) {
        return jdbc.sql("""
                SELECT count(*) FROM users
                WHERE company_id = :company AND company_role = 'superadmin' AND status = 'active'
                """)
            .param("company", companyId)
            .query(Integer.class)
            .single();
    }

    /** 自己能改的设置：语言、深浅色和聊天背景（null 是没选过；名字只有管理员能改，见 rename）。 */
    void updatePreferences(UUID id, String locale, String theme, String wallpaper) {
        jdbc.sql("""
                UPDATE users SET locale = :locale, theme = :theme, wallpaper = :wallpaper, updated_at = now()
                 WHERE id = :id
                """)
            .param("id", id)
            .param("locale", locale)
            .param("theme", theme)
            .param("wallpaper", wallpaper)
            .update();
    }

    /** 自己改电话（null 是清空）。 */
    void updatePhone(UUID id, String phone) {
        jdbc.sql("UPDATE users SET phone = :phone, updated_at = now() WHERE id = :id")
            .param("id", id)
            .param("phone", phone)
            .update();
    }

    /** 管理员改资料卡上的部门（第一个是主部门，空的是不在任何部门）、电话（null 是清空）。 */
    void updateProfile(UUID id, List<UUID> departmentIds, String phone) {
        jdbc.sql("""
                UPDATE users SET department_id = :department, phone = :phone, updated_at = now()
                 WHERE id = :id
                """)
            .param("id", id)
            .param("department", departmentIds.isEmpty() ? null : departmentIds.getFirst())
            .param("phone", phone)
            .update();
        jdbc.sql("DELETE FROM user_more_departments WHERE user_id = :id").param("id", id).update();
        for (var more : departmentIds.stream().skip(1).distinct().toList()) {
            jdbc.sql("INSERT INTO user_more_departments (user_id, department_id) VALUES (:id, :department)")
                .param("id", id).param("department", more).update();
        }
    }

    private static OffsetDateTime timestamp(Instant instant) {
        return instant == null ? null : instant.atOffset(ZoneOffset.UTC);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static Department department(ResultSet rs) throws SQLException {
        var id = rs.getObject("department_id", UUID.class);
        return id == null ? null : new Department(id, rs.getString("department_zh"), rs.getString("department_en"));
    }

    /** 他在的所有部门：主部门在第一个，别的按名字排。 */
    private static List<Department> departments(ResultSet rs) throws SQLException {
        var all = new ArrayList<Department>();
        var main = department(rs);
        if (main != null) {
            all.add(main);
        }
        // 一个也没有时是空的一维数组，有的时候每个元素是 [id, 中文名, 英文名]
        for (var one : (Object[]) rs.getArray("more_departments").getArray()) {
            var d = (Object[]) one;
            all.add(new Department(UUID.fromString((String) d[0]), (String) d[1], (String) d[2]));
        }
        return List.copyOf(all);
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
            rs.getBoolean("must_change_password"),
            instant(rs, "temp_password_expires_at"),
            instant(rs, "last_sign_in_at"),
            instant(rs, "created_at"),
            rs.getString("avatar_key"),
            department(rs),
            departments(rs),
            rs.getString("phone"),
            rs.getBoolean("platform_admin"),
            rs.getString("cover_key"),
            rs.getString("wallpaper"),
            rs.getString("wallpaper_key"));
    }
}
