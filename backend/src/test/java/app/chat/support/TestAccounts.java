package app.chat.support;

import java.util.Locale;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * 测试里直接往数据库建公司和账号，不走申请、审批和邮件。
 * 账号都是能用的，没有用户名，密码是 {@link IntegrationTest#PASSWORD}，已经同意了当前版本的隐私说明。
 * 数据库是所有测试共用的，大多数人都在 kunzz 里：用不重复的邮箱（邮箱全局唯一），查列表时按 id 找，
 * 不要求列表里只有自己建的。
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

    /** kunzz 里一个能用的员工，用邮箱登录。 */
    public UUID employee(String email, String displayName) {
        return insertActive(company("kunzz"), email, displayName);
    }

    /**
     * 别的公司里一个有密码、能用的账号（公司没有就建一个，建的时候是能用的）。他能登录，但和 kunzz 完全隔开（ADR-0025）。
     */
    public UUID elsewhere(String companyCode, String email, String displayName) {
        return insertActive(company(companyCode), email, displayName);
    }

    /** 一家新公司里一个有密码的账号，然后把这家公司停用：他登录不了。 */
    public UUID inDisabledCompany(String email, String displayName) {
        var companyId = company("x" + UUID.randomUUID().toString().substring(0, 8));
        var id = insertActive(companyId, email, displayName);
        jdbc.sql("UPDATE companies SET disabled_at = now() WHERE id = :id").param("id", companyId).update();
        return id;
    }

    /** 这个账号所在的公司 id。 */
    public UUID companyOf(UUID userId) {
        return jdbc.sql("SELECT company_id FROM users WHERE id = :id").param("id", userId).query(UUID.class).single();
    }

    /** kunzz 里能用、但还没有密码的账号（老账号那样），没同意隐私说明。点忘记密码会收到设密码链接。 */
    public UUID withoutPassword(String email, String displayName) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, company_id, email, email_verified_at, display_name, locale, status)
                VALUES (:id, :company, :email, now(), :name, 'zh-CN', 'active')
                """)
            .param("id", id)
            .param("company", company("kunzz"))
            .param("email", email.trim().toLowerCase(Locale.ROOT))
            .param("name", displayName)
            .update();
        return id;
    }

    /** kunzz 里一条以前留下的等审核申请（现在不能申请了，老数据里可能还有）。 */
    public UUID pending(String email, String displayName) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, company_id, email, display_name, locale, status)
                VALUES (:id, :company, :email, :name, 'en', 'pending')
                """)
            .param("id", id)
            .param("company", company("kunzz"))
            .param("email", email.trim().toLowerCase(Locale.ROOT))
            .param("name", displayName)
            .update();
        return id;
    }

    public void makeSuperadmin(UUID userId) {
        jdbc.sql("UPDATE users SET company_role = 'superadmin' WHERE id = :id").param("id", userId).update();
    }

    public void makePlatformAdmin(UUID userId) {
        jdbc.sql("UPDATE users SET platform_admin = true WHERE id = :id").param("id", userId).update();
    }

    private UUID insertActive(UUID companyId, String email, String displayName) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO users (id, company_id, email, email_verified_at, password_hash, display_name, locale, status)
                VALUES (:id, :company, :email, now(), :hash, :name, 'zh-CN', 'active')
                """)
            .param("id", id)
            .param("company", companyId)
            .param("email", email.trim().toLowerCase(Locale.ROOT))
            .param("hash", passwordHash)
            .param("name", displayName)
            .update();
        jdbc.sql("INSERT INTO consents (id, user_id, policy_version) VALUES (:id, :user, :version)")
            .param("id", UUID.randomUUID())
            .param("user", id)
            .param("version", policyVersion)
            .update();
        return id;
    }
}
