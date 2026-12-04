package app.chat.support;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * 测试里直接往数据库建公司和账号，不走申请、审批和邮件。
 * 账号都是能用的，密码是 {@link IntegrationTest#PASSWORD}，已经同意了当前版本的隐私说明。
 * 数据库是所有测试共用的：要一家干净的公司就用不重复的公司 ID。
 */
@Component
public class TestAccounts {

    /** V8 建的 kunzz 公司的名字（用户定的写法）。 */
    public static final String KUNZZ_NAME = "Kunzz Holdings Sdn.Bhd";

    private final JdbcClient jdbc;
    private final String policyVersion;
    /** Argon2 算一次要几十毫秒，所有测试账号共用同一个哈希。 */
    private final String passwordHash;

    TestAccounts(JdbcClient jdbc, PasswordEncoder encoder, @Value("${chat.privacy.policy-version}") String policyVersion) {
        this.jdbc = jdbc;
        this.policyVersion = policyVersion;
        this.passwordHash = encoder.encode(IntegrationTest.PASSWORD);
    }

    /** 公司 ID 对应的公司，没有就建一个（名字就用公司 ID）。返回公司的 id。 */
    public UUID company(String code) {
        jdbc.sql("INSERT INTO companies (code, name) VALUES (:code, :code) ON CONFLICT (code) DO NOTHING")
            .param("code", code)
            .update();
        return jdbc.sql("SELECT id FROM companies WHERE code = :code").param("code", code).query(UUID.class).single();
    }

    /** 公司里一个能用的员工，登录名是 username@companyCode。 */
    public UUID employee(String companyCode, String username, String email, String displayName) {
        return insertActive(company(companyCode), username, email, displayName);
    }

    /** kunzz 里还没有用户名的老账号，只能用邮箱登录。 */
    public UUID legacy(String email, String displayName) {
        return insertActive(company("kunzz"), null, email, displayName);
    }

    public void makeSuperadmin(UUID userId) {
        jdbc.sql("UPDATE users SET company_role = 'superadmin' WHERE id = :id").param("id", userId).update();
    }

    /** 像刚拿到临时密码一样：必须先改密码，expires 以后临时密码过期。密码还是 {@link IntegrationTest#PASSWORD}。 */
    public void requirePasswordChange(UUID userId, Instant expires) {
        jdbc.sql("UPDATE users SET must_change_password = true, temp_password_expires_at = :expires WHERE id = :id")
            .param("id", userId)
            .param("expires", Timestamp.from(expires))
            .update();
    }

    public void makePlatformAdmin(UUID userId) {
        jdbc.sql("UPDATE users SET platform_admin = true WHERE id = :id").param("id", userId).update();
    }

    private UUID insertActive(UUID companyId, String username, String email, String displayName) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, company_id, email, email_verified_at, password_hash, display_name, locale,
                                   username, status)
                VALUES (:id, :company, :email, now(), :hash, :name, 'zh-CN', :username, 'active')
                """)
            .param("id", id)
            .param("company", companyId)
            .param("email", email.trim().toLowerCase(Locale.ROOT))
            .param("hash", passwordHash)
            .param("name", displayName)
            .param("username", username)
            .update();
        jdbc.sql("INSERT INTO consents (id, user_id, policy_version) VALUES (:id, :user, :version)")
            .param("id", UUID.randomUUID())
            .param("user", id)
            .param("version", policyVersion)
            .update();
        return id;
    }
}
