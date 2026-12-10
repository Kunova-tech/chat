package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.identity.internal.AdminBootstrap;
import app.chat.support.IntegrationTest;
import app.chat.support.TestAccounts;
import java.io.IOException;
import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 启动时的管理员：开发用的 admin@chat.test（kunzz 里，密码在 build/test-dev-admin.properties）和
 * PLATFORM_ADMIN_EMAIL（第一个管理员：kunzz 里没有能用的管理员时才建或设成管理员，发设密码链接）。
 * 数据库是所有测试共用的：要「kunzz 里没有能用的管理员」的用例，先记下现在能用的管理员、
 * 临时取消（或停用）他们，用例结束在 finally 里恢复。用例自己建的人都用随机邮箱。
 */
@ExtendWith(OutputCaptureExtension.class)
class AdminBootstrapTests extends IntegrationTest {

    private static final String NEW_PASSWORD = "My-own-password-1";
    private static final Path TEST_DEV_FILE = Path.of("build/test-dev-admin.properties");

    @Autowired
    JdbcClient jdbc;

    @Autowired
    AdminBootstrap bootstrap;

    // ---- 开发用的 admin@chat.test ----

    @Test
    void devAdminSignsInWithEmail(@TempDir Path dir) throws IOException {
        var file = dir.resolve("dev-admin.properties");
        try {
            assertThat(bootstrap.ensureDevAdmin(file, false)).isTrue();
            var password = passwordIn(file);
            assertThat(password).isNotBlank();

            var device = client();
            var login = device.post("/api/auth/login", Map.of("email", "  Admin@Chat.test ", "password", password));

            assertThat(login.status()).as(login.body()).isEqualTo(200);
            var me = device.get("/api/me").json();
            assertThat(me.path("role").asString()).isEqualTo("superadmin");
            assertThat(me.path("policyAccepted").asBoolean()).isTrue();
            assertThat(me.path("platformAdmin").asBoolean()).isTrue();
            assertThat(me.path("displayName").asString()).isEqualTo("Dev Admin");
            assertThat(me.path("email").asString()).isEqualTo(AdminBootstrap.DEV_EMAIL);
            assertThat(me.path("companyName").asString()).isEqualTo(TestAccounts.KUNZZ_NAME);
            assertThat(device.get("/api/admin/employees").status()).isEqualTo(200);
            // 密码不出现在接口里
            assertThat(login.body() + device.get("/api/me").body()).doesNotContain(password);
            // 不再建 dev 公司
            assertThat(jdbc.sql("SELECT count(*) FROM companies WHERE code = 'dev'").query(Long.class).single())
                .isZero();
        } finally {
            // 换回大家共用的密码文件
            assertThat(bootstrap.ensureDevAdmin(TEST_DEV_FILE, false)).isTrue();
        }
    }

    /** 开发管理员被改坏了（停用、不是管理员、没密码）：再启动一次就修好，还是同一个账号。 */
    @Test
    void devAdminIsFixedOnNextStart() {
        var id = devAdminId();
        jdbc.sql("UPDATE users SET status = 'disabled', company_role = NULL, password_hash = NULL WHERE id = :id")
            .param("id", id).update();

        assertThat(bootstrap.ensureDevAdmin(TEST_DEV_FILE, false)).isTrue();

        assertThat(role(id)).isEqualTo("superadmin");
        assertThat(status(id)).isEqualTo("active");
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email = 'admin@chat.test'").query(Long.class).single())
            .isEqualTo(1);
        var login = client().post("/api/auth/login",
            Map.of("email", AdminBootstrap.DEV_EMAIL, "password", passwordIn(TEST_DEV_FILE)));
        assertThat(login.status()).as(login.body()).isEqualTo(200);
    }

    /** prod 配置下不建：返回 false，库里没有这个邮箱的账号，也不写密码文件。 */
    @Test
    void devAdminRefusedUnderProdProfile(@TempDir Path dir) {
        var file = dir.resolve("dev-admin.properties");
        // 共用的库里启动时已经建了 admin@chat.test：先把它的邮箱挪开，结束时换回来
        var id = devAdminId();
        var parked = "parked-" + UUID.randomUUID().toString().substring(0, 8) + "@chat.test";
        jdbc.sql("UPDATE users SET email = :e WHERE id = :id").param("e", parked).param("id", id).update();
        try {
            assertThat(bootstrap.ensureDevAdmin(file, true)).isFalse();

            assertThat(file).doesNotExist();
            assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email = :e").param("e", AdminBootstrap.DEV_EMAIL)
                .query(Long.class).single()).isZero();
        } finally {
            jdbc.sql("UPDATE users SET email = :e WHERE id = :id").param("e", AdminBootstrap.DEV_EMAIL).param("id", id)
                .update();
        }
    }

    // ---- 第一个管理员（PLATFORM_ADMIN_EMAIL） ----

    @Test
    void firstAdminCreatedWhenNoAdminExists() {
        var email = uniqueEmail("first-it");
        withoutActiveAdmins(false, () -> {
            bootstrap.configureFirstAdmin(" " + email.toUpperCase(Locale.ROOT), "Ivy");

            var id = kunzzUser(email);
            assertThat(role(id)).isEqualTo("superadmin");
            assertThat(status(id)).isEqualTo("active");
            assertThat(hasPassword(id)).isFalse();
            assertThat(hasUsername(id)).isFalse();
        });

        assertThat(mail.to(email)).hasSize(1);
        assertThat(mail.last(email).text()).doesNotContain("临时密码");
        var device = client();
        var set = device.post("/api/auth/password/set", Map.of("token", mail.setPasswordToken(email),
            "password", NEW_PASSWORD));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        var me = device.get("/api/me").json();
        assertThat(me.path("role").asString()).isEqualTo("superadmin");
        assertThat(me.path("displayName").asString()).isEqualTo("Ivy");
        assertThat(me.path("platformAdmin").asBoolean()).isFalse();
        // 隐私说明留给他自己同意
        assertThat(me.path("policyAccepted").asBoolean()).isFalse();

        // 再启动一次：不多建、不再发
        bootstrap.configureFirstAdmin(email, "Ivy");
        assertThat(mail.to(email)).hasSize(1);
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email = :e").param("e", email).query(Long.class).single())
            .isEqualTo(1);
    }

    /**
     * 启动时建的管理员还没设密码：第一次的邮件没发出去、或者链接过期了，下次启动换一个新链接再发（这时库里已经有他这个管理员）；
     * 链接还有效、也发出去了就不再发；设好密码以后不再管。
     */
    @Test
    void firstAdminRemailedWhileLinkExpired() {
        var email = uniqueEmail("unlucky-it");
        mail.failFor(email);
        withoutActiveAdmins(false, () -> bootstrap.configureFirstAdmin(email, "Unlucky Admin"));
        assertThat(mail.to(email)).isEmpty();
        var id = kunzzUser(email);

        mail.recover(email);
        bootstrap.configureFirstAdmin(email, "Unlucky Admin");
        assertThat(mail.to(email)).hasSize(1);
        var first = mail.setPasswordToken(email);

        // 发出去了、还没过期：不再换
        bootstrap.configureFirstAdmin(email, "Unlucky Admin");
        assertThat(mail.to(email)).hasSize(1);

        // 过期了还没设密码：换一个新的再发，旧的作废
        expireLinks(id);
        bootstrap.configureFirstAdmin(email, "Unlucky Admin");
        assertThat(mail.to(email)).hasSize(2);
        var second = mail.setPasswordToken(email);
        assertThat(second).isNotEqualTo(first);
        assertThat(client().post("/api/auth/password/set/check", Map.of("token", first)).status()).isEqualTo(410);
        assertThat(client().post("/api/auth/password/set", Map.of("token", second, "password", NEW_PASSWORD))
            .status()).isEqualTo(200);

        // 设好密码了：再有链接过期也不管（他已经能登录）
        expireLinks(id);
        bootstrap.configureFirstAdmin(email, "Unlucky Admin");
        assertThat(mail.to(email)).hasSize(2);
    }

    /** 已经有能用的管理员：给的邮箱是个普通员工，也不把他设成管理员（不推翻别的管理员的决定），不发信。 */
    @Test
    void nothingHappensWhenAnAdminExists() {
        var boss = accounts.employee(uniqueEmail("boss"), "Existing Boss");
        accounts.makeSuperadmin(boss);
        var email = uniqueEmail("plain");
        var id = accounts.employee(email, "Plain Worker");
        var newcomer = uniqueEmail("late-it");

        bootstrap.configureFirstAdmin(email, "Plain Worker");
        bootstrap.configureFirstAdmin(newcomer, "Late Admin");

        assertThat(role(id)).isEqualTo("none");
        assertThat(mail.to(email)).isEmpty();
        assertThat(mail.to(newcomer)).isEmpty();
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email = :e").param("e", newcomer).query(Long.class)
            .single()).isZero();
    }

    /**
     * 所有管理员都被停用了（全被锁在外面，开发管理员这个超级管理员也停用了）：这个邮箱已有的员工账号设成管理员，
     * 也设成超级管理员。
     */
    @Test
    void existingAccountPromotedOnlyWhenLockedOut() {
        var email = uniqueEmail("rescuer");
        var id = accounts.employee(email, "Rescuer");

        // 还有管理员的时候不动
        bootstrap.configureFirstAdmin(email, null);
        assertThat(role(id)).isEqualTo("none");
        assertThat(platformAdmin(id)).isFalse();

        try {
            withoutActiveAdmins(true, () -> {
                bootstrap.configureFirstAdmin("  " + email.toUpperCase(Locale.ROOT) + " ", null);
                assertThat(role(id)).isEqualTo("superadmin");
                assertThat(platformAdmin(id)).isTrue();
            });

            // 他有密码，不发设密码链接
            assertThat(mail.to(email)).isEmpty();
            var me = signedIn(email).get("/api/me").json();
            assertThat(me.path("role").asString()).isEqualTo("superadmin");
            assertThat(me.path("platformAdmin").asBoolean()).isTrue();
        } finally {
            // 共用的库：不留第二个超级管理员
            jdbc.sql("UPDATE users SET platform_admin = false WHERE id = :id").param("id", id).update();
        }
    }

    /**
     * 哪里都没有能用的超级管理员（kunzz 里还有管理员）：这个邮箱已有的账号（不管哪家公司）设成超级管理员，
     * 不动他的公司管理员身份；邮箱没有账号、给了真名，就在 kunzz 里建一个（kunzz 管理员 + 超级管理员）。
     */
    @Test
    void superAdminGrantedWhenNoneExists() {
        var email = uniqueEmail("chief");
        var id = accounts.elsewhere("x" + UUID.randomUUID().toString().substring(0, 8), email, "Chief Elsewhere");
        var newcomer = uniqueEmail("chief-new-it");
        List<UUID> created = new java.util.ArrayList<>();
        try {
            withoutPlatformAdmins(() -> {
                bootstrap.configureFirstAdmin(email, null);
                assertThat(platformAdmin(id)).isTrue();
                assertThat(role(id)).isEqualTo("none");
            });
            jdbc.sql("UPDATE users SET platform_admin = false WHERE id = :id").param("id", id).update();

            withoutPlatformAdmins(() -> {
                bootstrap.configureFirstAdmin(newcomer, "Chief Newcomer");
                var newId = kunzzUser(newcomer);
                created.add(newId);
                assertThat(platformAdmin(newId)).isTrue();
                assertThat(role(newId)).isEqualTo("superadmin");
            });
            assertThat(mail.to(newcomer)).hasSize(1);

            // 已经有超级管理员了：再启动不动别人
            var other = uniqueEmail("not-chief");
            var otherId = accounts.employee(other, "Not Chief");
            bootstrap.configureFirstAdmin(other, null);
            assertThat(platformAdmin(otherId)).isFalse();
        } finally {
            jdbc.sql("UPDATE users SET platform_admin = false WHERE id = :id").param("id", id).update();
            created.forEach(newId -> jdbc.sql("UPDATE users SET platform_admin = false WHERE id = :id")
                .param("id", newId).update());
        }
    }

    /** 没有管理员、邮箱也没有账号，但没给真名：不建，只记一条警告（日志里没有邮箱）。没设邮箱什么都不做。 */
    @Test
    void withoutNameNothingIsCreated(CapturedOutput output) {
        var email = uniqueEmail("nameless-it");
        withoutActiveAdmins(false, () -> {
            bootstrap.configureFirstAdmin(email, "  ");
            bootstrap.configureFirstAdmin(email, null);
            bootstrap.configureFirstAdmin("", "Nobody");
            bootstrap.configureFirstAdmin(null, null);
        });

        assertThat(mail.to(email)).isEmpty();
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email = :e").param("e", email).query(Long.class).single())
            .isZero();
        assertThat(output.getAll()).contains("PLATFORM_ADMIN_NAME").doesNotContain(email);
    }

    /**
     * 不是启动时建的、还没设密码的管理员（比如以前平台后台建的）：启动时不给他补发，
     * 由别的管理员点「发设置密码链接」，或者他自己点忘记密码。
     */
    @Test
    void leavesAdminsItDidNotCreateAlone() {
        var email = uniqueEmail("console");
        var id = accounts.employee(email, "Console Admin");
        accounts.makeSuperadmin(id);
        jdbc.sql("UPDATE users SET password_hash = NULL WHERE id = :id").param("id", id).update();

        bootstrap.configureFirstAdmin(email, "Console Admin");

        assertThat(mail.to(email)).isEmpty();
        assertThat(role(id)).isEqualTo("superadmin");
    }

    // ---- 工具 ----

    /**
     * kunzz 里现在能用的管理员先记下来，临时取消管理员（disable 为真时改成停用），跑完 body 在 finally 里恢复。
     * 数据库是共用的，不恢复会影响别的测试。
     */
    private void withoutActiveAdmins(boolean disable, Runnable body) {
        List<UUID> admins = jdbc.sql("""
                SELECT id FROM users
                 WHERE company_id = (SELECT id FROM companies WHERE code = 'kunzz')
                   AND company_role = 'superadmin' AND status = 'active'
                """)
            .query(UUID.class).list();
        var change = disable ? "UPDATE users SET status = 'disabled' WHERE id IN (:ids)"
            : "UPDATE users SET company_role = NULL WHERE id IN (:ids)";
        var restore = disable ? "UPDATE users SET status = 'active' WHERE id IN (:ids)"
            : "UPDATE users SET company_role = 'superadmin' WHERE id IN (:ids)";
        if (!admins.isEmpty()) {
            jdbc.sql(change).param("ids", admins).update();
        }
        try {
            body.run();
        } finally {
            if (!admins.isEmpty()) {
                jdbc.sql(restore).param("ids", admins).update();
            }
        }
    }

    /** 现在所有的超级管理员先临时取消，跑完 body 在 finally 里恢复。 */
    private void withoutPlatformAdmins(Runnable body) {
        List<UUID> admins = jdbc.sql("SELECT id FROM users WHERE platform_admin").query(UUID.class).list();
        if (!admins.isEmpty()) {
            jdbc.sql("UPDATE users SET platform_admin = false WHERE id IN (:ids)").param("ids", admins).update();
        }
        try {
            body.run();
        } finally {
            if (!admins.isEmpty()) {
                jdbc.sql("UPDATE users SET platform_admin = true WHERE id IN (:ids)").param("ids", admins).update();
            }
        }
    }

    private boolean platformAdmin(UUID userId) {
        return jdbc.sql("SELECT platform_admin FROM users WHERE id = :id").param("id", userId)
            .query(Boolean.class).single();
    }

    private UUID devAdminId() {
        return kunzzUser(AdminBootstrap.DEV_EMAIL);
    }

    private UUID kunzzUser(String email) {
        return jdbc.sql("""
                SELECT id FROM users WHERE email = :e AND company_id = (SELECT id FROM companies WHERE code = 'kunzz')
                """)
            .param("e", email).query(UUID.class).single();
    }

    /** 这个人还没用过的链接全部改成已经过期。 */
    private void expireLinks(UUID userId) {
        jdbc.sql("UPDATE user_tokens SET expires_at = now() - interval '1 minute' WHERE user_id = :id AND used_at IS NULL")
            .param("id", userId).update();
    }

    private String role(UUID userId) {
        return jdbc.sql("SELECT coalesce(company_role, 'none') FROM users WHERE id = :id").param("id", userId)
            .query(String.class).single();
    }

    private String status(UUID userId) {
        return jdbc.sql("SELECT status FROM users WHERE id = :id").param("id", userId).query(String.class).single();
    }

    private boolean hasPassword(UUID userId) {
        return jdbc.sql("SELECT password_hash IS NOT NULL FROM users WHERE id = :id").param("id", userId)
            .query(Boolean.class).single();
    }

    private boolean hasUsername(UUID userId) {
        return jdbc.sql("SELECT username IS NOT NULL FROM users WHERE id = :id").param("id", userId)
            .query(Boolean.class).single();
    }

    private static String passwordIn(Path file) {
        var props = new Properties();
        try (Reader reader = Files.newBufferedReader(file)) {
            props.load(reader);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        return props.getProperty("password");
    }
}
