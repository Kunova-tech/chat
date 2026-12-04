package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.identity.internal.PlatformBootstrap;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.io.IOException;
import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/**
 * 平台后台（/api/platform/**）：只有平台管理员能用；建公司和第一个超级管理员、加超级管理员、改邮箱、重发临时密码、
 * 停用和恢复公司。还有启动时的平台管理员：开发用的 admin@dev（密码在 build/test-dev-admin.properties）和 PLATFORM_ADMIN_EMAIL。
 * 数据库是所有测试共用的：每个用例自己建平台管理员（在他自己的新公司里）和要操作的公司。
 */
class PlatformTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Autowired
    PlatformBootstrap bootstrap;

    /** 测试里建的账号：id、登录名、邮箱、已登录的客户端。 */
    record Person(UUID id, String login, String email, ApiClient client) {
    }

    @Test
    void onlyPlatformAdmin() {
        var code = newCompanyCode();
        var worker = person(code, "Plain Worker");
        var admin = person(code, "Company Admin");
        accounts.makeSuperadmin(admin.id());

        for (var who : List.of(worker.client(), admin.client())) {
            var list = who.get("/api/platform/companies");
            assertThat(list.status()).as(list.body()).isEqualTo(404);
            assertThat(list.code()).isEqualTo("not_found");
            // 请求体不合格也一样是 404，不让人从 400 看出接口存在
            var create = who.post("/api/platform/companies", Map.of("code", "Bad Code"));
            assertThat(create.status()).isEqualTo(404);
            assertThat(create.code()).isEqualTo("not_found");
        }
        assertThat(client().get("/api/platform/companies").status()).isEqualTo(401);
    }

    @Test
    void createCompanyWithFirstAdmin() {
        var platform = platformAdmin();
        var email = uniqueEmail("tak");

        var res = platform.client().post("/api/platform/companies", Map.of("code", "acme", "name", "Acme Sdn Bhd",
            "adminName", "Tan Ah Kow", "adminEmail", email, "locale", "en"));

        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var company = res.json().path("company");
        assertThat(company.path("code").asString()).isEqualTo("acme");
        assertThat(company.path("name").asString()).isEqualTo("Acme Sdn Bhd");
        assertThat(company.path("employeeCount").asInt()).isEqualTo(1);
        assertThat(company.path("pendingCount").asInt()).isZero();
        assertThat(company.path("disabled").asBoolean()).isFalse();
        var admin = res.json().path("admin");
        assertThat(admin.path("username").asString()).isEqualTo("tak@acme");
        assertThat(admin.path("mailSent").asBoolean()).isTrue();
        var temp = mail.tempPassword(email);
        assertThat(mail.username(email)).isEqualTo("tak@acme");
        // 临时密码只在邮件里
        assertThat(res.body()).doesNotContain(temp);

        var device = client();
        var login = device.post("/api/auth/login", Map.of("username", "tak@acme", "password", temp));
        assertThat(login.status()).as(login.body()).isEqualTo(200);
        var me = device.get("/api/me").json();
        assertThat(me.path("role").asString()).isEqualTo("superadmin");
        assertThat(me.path("mustChangePassword").asBoolean()).isTrue();
        assertThat(me.path("companyName").asString()).isEqualTo("Acme Sdn Bhd");
        assertThat(me.path("id").asString()).isEqualTo(admin.path("userId").asString());
        assertThat(client().get("/api/companies/acme").status()).isEqualTo(200);

        var listed = find(platform.client().get("/api/platform/companies").json(), "acme");
        assertThat(listed.path("id").asString()).isEqualTo(company.path("id").asString());
        var companyId = UUID.fromString(company.path("id").asString());
        assertThat(actions(companyId)).containsExactly("create_company:" + platform.id(),
            "grant_superadmin:" + platform.id());
    }

    @Test
    void duplicateCodeIs409() {
        var platform = platformAdmin();
        var code = newCompanyCode();
        assertThat(createCompany(platform, code, "First Admin", uniqueEmail("first")).status()).isEqualTo(201);

        for (var taken : List.of(code, "kunzz")) {
            var again = createCompany(platform, taken, "Second Admin", uniqueEmail("second"));
            assertThat(again.status()).as(taken).isEqualTo(409);
            assertThat(again.code()).isEqualTo("company_code_taken");
        }
    }

    @Test
    void badCodeIs400() {
        var platform = platformAdmin();
        for (var code : List.of("Acme", "a", "-acme", "acme_1")) {
            var res = createCompany(platform, code, "Bad Code", uniqueEmail("bad"));
            assertThat(res.status()).as(code).isEqualTo(400);
            assertThat(res.code()).isEqualTo("validation_failed");
        }
        assertThat(jdbc.sql("SELECT count(*) FROM companies WHERE lower(code) = 'acme_1'").query(Long.class).single())
            .isZero();
    }

    @Test
    void nameWithoutLettersNeedsUsername() {
        var platform = platformAdmin();
        var code = newCompanyCode();
        var email = uniqueEmail("zhang");

        var res = createCompany(platform, code, "张三", email);

        assertThat(res.status()).as(res.body()).isEqualTo(400);
        assertThat(res.code()).isEqualTo("username_required");
        assertThat(client().get("/api/companies/" + code).status()).isEqualTo(404);
        assertThat(mail.to(email)).isEmpty();

        var body = new HashMap<String, Object>(Map.of("code", code, "name", "Zhang Co", "adminName", "张三",
            "adminEmail", email, "adminUsername", " ZhangSan ", "locale", "zh-CN"));
        var named = platform.client().post("/api/platform/companies", body);
        assertThat(named.status()).as(named.body()).isEqualTo(201);
        assertThat(named.json().path("admin").path("username").asString()).isEqualTo("zhangsan@" + code);
    }

    @Test
    void disableCompanyLocksEveryone() {
        var platform = platformAdmin();
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var worker = person(code, "Locked Worker");
        var other = person(newCompanyCode(), "Other Company Worker");

        var disabled = platform.client().post("/api/platform/companies/" + companyId + "/disable", null);

        assertThat(disabled.status()).as(disabled.body()).isEqualTo(204);
        assertThat(worker.client().get("/api/me").status()).isEqualTo(401);
        var login = login(worker.login(), PASSWORD);
        assertThat(login.status()).isEqualTo(401);
        assertThat(login.code()).isEqualTo("invalid_credentials");
        var join = client().get("/api/companies/" + code);
        assertThat(join.status()).isEqualTo(404);
        assertThat(join.code()).isEqualTo("company_not_found");
        assertThat(find(platform.client().get("/api/platform/companies").json(), code).path("disabled").asBoolean())
            .isTrue();
        // 别家公司的人不受影响
        assertThat(other.client().get("/api/me").status()).isEqualTo(200);
        // 再停用一次也是 204，什么都不变
        assertThat(platform.client().post("/api/platform/companies/" + companyId + "/disable", null).status())
            .isEqualTo(204);

        assertThat(platform.client().post("/api/platform/companies/" + companyId + "/enable", null).status())
            .isEqualTo(204);
        assertThat(signedIn(worker.login()).get("/api/me").status()).isEqualTo(200);
        assertThat(client().get("/api/companies/" + code).status()).isEqualTo(200);
        assertThat(actions(companyId)).containsExactly("disable_company:" + platform.id(),
            "enable_company:" + platform.id());

        // 不能停用自己所在的公司
        var own = platform.client().post("/api/platform/companies/" + platform.companyId() + "/disable", null);
        assertThat(own.status()).isEqualTo(409);
        assertThat(own.code()).isEqualTo("cannot_disable_own_company");
        // 没有这家公司
        var missing = platform.client().post("/api/platform/companies/" + UUID.randomUUID() + "/disable", null);
        assertThat(missing.status()).isEqualTo(404);
        assertThat(missing.code()).isEqualTo("company_not_found");
    }

    @Test
    void enablingCompanyKeepsDisabledEmployeesDisabled() {
        var platform = platformAdmin();
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var gone = person(code, "Gone Worker");
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", gone.id()).update();

        assertThat(platform.client().post("/api/platform/companies/" + companyId + "/disable", null).status())
            .isEqualTo(204);
        assertThat(platform.client().post("/api/platform/companies/" + companyId + "/enable", null).status())
            .isEqualTo(204);

        assertThat(login(gone.login(), PASSWORD).status()).isEqualTo(401);
        assertThat(jdbc.sql("SELECT status FROM users WHERE id = :id").param("id", gone.id()).query(String.class)
            .single()).isEqualTo("disabled");
    }

    @Test
    void promoteExistingEmployee() {
        var platform = platformAdmin();
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var worker = person(code, "Promoted Worker");
        var outsider = person(newCompanyCode(), "Outsider Worker");
        var base = "/api/platform/companies/" + companyId;

        var picker = platform.client().get(base + "/employees?q=promoted");
        assertThat(picker.status()).as(picker.body()).isEqualTo(200);
        assertThat(picker.json().size()).isEqualTo(1);
        var row = picker.json().get(0);
        assertThat(row.path("id").asString()).isEqualTo(worker.id().toString());
        assertThat(row.path("displayName").asString()).isEqualTo("Promoted Worker");
        assertThat(row.path("username").asString()).isEqualTo(worker.login());
        // 只给选人要用的字段
        assertThat(row.has("email")).isFalse();

        var res = platform.client().put(base + "/superadmins/" + worker.id(), null);

        assertThat(res.status()).as(res.body()).isEqualTo(204);
        assertThat(worker.client().get("/api/me").json().path("role").asString()).isEqualTo("superadmin");
        var admins = platform.client().get(base + "/superadmins");
        assertThat(admins.status()).isEqualTo(200);
        assertThat(ids(admins.json())).containsExactly(worker.id().toString());
        assertThat(worker.client().get("/api/admin/employees").status()).isEqualTo(200);
        // 已经是超级管理员的不再出现在选人列表里；再设一次也是 204
        assertThat(platform.client().get(base + "/employees?q=promoted").json().size()).isZero();
        assertThat(platform.client().put(base + "/superadmins/" + worker.id(), null).status()).isEqualTo(204);
        assertThat(actions(companyId)).containsExactly("grant_superadmin:" + platform.id());

        // 别家公司的人不能设成这家公司的超级管理员
        var foreign = platform.client().put(base + "/superadmins/" + outsider.id(), null);
        assertThat(foreign.status()).isEqualTo(404);
        assertThat(foreign.code()).isEqualTo("employee_not_found");
        assertThat(outsider.client().get("/api/me").json().path("role").asString()).isEqualTo("employee");
    }

    @Test
    void addSuperadminToExistingCompany() {
        var platform = platformAdmin();
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var worker = person(code, "Existing Worker");
        var base = "/api/platform/companies/" + companyId + "/superadmins";
        var email = uniqueEmail("second");

        var res = platform.client().post(base, Map.of("displayName", "Lee Wei-Jie", "email", email, "locale", "zh-CN"));

        assertThat(res.status()).as(res.body()).isEqualTo(201);
        assertThat(res.json().path("username").asString()).isEqualTo("lwj@" + code);
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        assertThat(mail.username(email)).isEqualTo("lwj@" + code);
        var device = client();
        assertThat(device.post("/api/auth/login", Map.of("username", "lwj@" + code, "password",
            mail.tempPassword(email))).status()).isEqualTo(200);
        assertThat(device.get("/api/me").json().path("role").asString()).isEqualTo("superadmin");

        // 邮箱本公司已经有人用：409 email_taken；用户名已经被占：409 username_taken
        var sameEmail = platform.client().post(base, Map.of("displayName", "Dup Mail", "email", worker.email()));
        assertThat(sameEmail.status()).isEqualTo(409);
        assertThat(sameEmail.code()).isEqualTo("email_taken");
        var sameName = platform.client().post(base, Map.of("displayName", "Some One", "email", uniqueEmail("x"),
            "username", "lwj"));
        assertThat(sameName.status()).isEqualTo(409);
        assertThat(sameName.code()).isEqualTo("username_taken");
        assertThat(platform.client().post("/api/platform/companies/" + UUID.randomUUID() + "/superadmins",
            Map.of("displayName", "No Company", "email", uniqueEmail("n"))).code()).isEqualTo("company_not_found");
    }

    @Test
    void fixSuperadminEmail() {
        var platform = platformAdmin();
        var code = newCompanyCode();
        var wrong = uniqueEmail("wrong");
        var created = createCompany(platform, code, "Mei Ling", wrong);
        assertThat(created.status()).as(created.body()).isEqualTo(201);
        var companyId = created.json().path("company").path("id").asString();
        var adminId = created.json().path("admin").path("userId").asString();
        var base = "/api/platform/companies/" + companyId + "/superadmins/" + adminId;
        var right = uniqueEmail("right");

        var patched = platform.client().patch(base, Map.of("email", "  " + right.toUpperCase(Locale.ROOT) + " "));
        assertThat(patched.status()).as(patched.body()).isEqualTo(200);
        assertThat(patched.json().path("email").asString()).isEqualTo(right);

        var resent = platform.client().post(base + "/resend-password", null);

        assertThat(resent.status()).as(resent.body()).isEqualTo(200);
        assertThat(resent.json().path("mailSent").asBoolean()).isTrue();
        assertThat(mail.username(right)).isEqualTo("ml@" + code);
        // 旧邮箱：建公司时的登录信息，加一封改邮箱的通知（不带密码，也不写新邮箱）
        assertThat(mail.to(wrong)).hasSize(2);
        var notice = mail.last(wrong);
        assertThat(notice.subject()).isEqualTo("你的账号邮箱改了");
        assertThat(notice.text()).doesNotContain(right).doesNotContain("临时密码");
        var temp = mail.tempPassword(right);
        assertThat(login("ml@" + code, temp).status()).isEqualTo(200);
        assertThat(actions(UUID.fromString(companyId))).containsExactly("create_company:" + platform.id(),
            "grant_superadmin:" + platform.id(), "edit_email:" + platform.id(), "resend_password:" + platform.id());

        // 不是这家公司超级管理员的人：404 superadmin_not_found
        var worker = person(code, "Plain Worker");
        var notAdmin = platform.client().post("/api/platform/companies/" + companyId + "/superadmins/" + worker.id()
            + "/resend-password", null);
        assertThat(notAdmin.status()).isEqualTo(404);
        assertThat(notAdmin.code()).isEqualTo("superadmin_not_found");
        // 不能给自己重发
        accounts.makeSuperadmin(platform.id());
        var self = platform.client().post("/api/platform/companies/" + platform.companyId() + "/superadmins/"
            + platform.id() + "/resend-password", null);
        assertThat(self.status()).isEqualTo(409);
        assertThat(self.code()).isEqualTo("cannot_target_self");
    }

    /** 已经登录过的超级管理员不能改邮箱：不然改邮箱 + 重发临时密码就能把他正在用的账号交给新邮箱。 */
    @Test
    void emailOfActiveSuperadminCannotChange() {
        var platform = platformAdmin();
        var code = newCompanyCode();
        var email = uniqueEmail("boss");
        var created = createCompany(platform, code, "Active Boss", email);
        var companyId = created.json().path("company").path("id").asString();
        var adminId = created.json().path("admin").path("userId").asString();
        assertThat(login(created.json().path("admin").path("username").asString(), mail.tempPassword(email)).status())
            .isEqualTo(200);

        var patched = platform.client().patch("/api/platform/companies/" + companyId + "/superadmins/" + adminId,
            Map.of("email", uniqueEmail("thief")));

        assertThat(patched.status()).as(patched.body()).isEqualTo(409);
        assertThat(patched.code()).isEqualTo("superadmin_active");
        assertThat(emailOf(UUID.fromString(adminId))).isEqualTo(email);
        assertThat(mail.to(email)).hasSize(1);

        // 平台管理员（就算还没登录过）也不能被别的平台管理员改邮箱
        var other = platformAdmin();
        accounts.makeSuperadmin(other.id());
        var before = emailOf(other.id());
        var onPlatformAdmin = platform.client().patch("/api/platform/companies/" + other.companyId() + "/superadmins/"
            + other.id(), Map.of("email", uniqueEmail("thief")));
        assertThat(onPlatformAdmin.status()).isEqualTo(409);
        assertThat(onPlatformAdmin.code()).isEqualTo("cannot_target_platform_admin");
        assertThat(emailOf(other.id())).isEqualTo(before);
    }

    /** 平台管理员不能停用另一个平台管理员所在的公司（停了只能改数据库才救得回来）。 */
    @Test
    void companyWithPlatformAdminCannotBeDisabled() {
        var platform = platformAdmin();
        var other = platformAdmin();

        var res = platform.client().post("/api/platform/companies/" + other.companyId() + "/disable", null);

        assertThat(res.status()).isEqualTo(409);
        assertThat(res.code()).isEqualTo("company_has_platform_admin");
        assertThat(jdbc.sql("SELECT disabled_at IS NULL FROM companies WHERE id = :id").param("id", other.companyId())
            .query(Boolean.class).single()).isTrue();
        assertThat(other.client().get("/api/me").status()).isEqualTo(200);
    }

    @Test
    void firstPlatformAdminIsCreatedOnAnEmptyCompany() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var email = uniqueEmail("first-it");

        bootstrap.configurePlatformAdmin(code, " " + email.toUpperCase(Locale.ROOT), "Hong Ming Soon", null);

        var id = userByEmail(companyId, email);
        assertThat(flags(id)).isEqualTo("true:superadmin");
        assertThat(mail.to(email)).hasSize(1);
        assertThat(mail.username(email)).isEqualTo("hms@" + code);
        var device = client();
        var login = device.post("/api/auth/login", Map.of("username", "hms@" + code, "password",
            mail.tempPassword(email)));
        assertThat(login.status()).as(login.body()).isEqualTo(200);
        var me = device.get("/api/me").json();
        assertThat(me.path("mustChangePassword").asBoolean()).isTrue();
        assertThat(me.path("platformAdmin").asBoolean()).isTrue();
        // 隐私说明留给他自己同意
        assertThat(me.path("policyAccepted").asBoolean()).isFalse();

        // 再启动一次：不多建、不再发
        bootstrap.configurePlatformAdmin(code, email, "Hong Ming Soon", null);
        assertThat(mail.to(email)).hasSize(1);
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE company_id = :c").param("c", companyId)
            .query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void firstPlatformAdminUsesTheConfiguredUsername() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var email = uniqueEmail("named-it");

        bootstrap.configurePlatformAdmin(code, email, "张三", " ItAdmin ");

        assertThat(mail.username(email)).isEqualTo("itadmin@" + code);
        assertThat(flags(userByEmail(companyId, email))).isEqualTo("true:superadmin");
    }

    /** 第一次启动时邮件没发出去、或者临时密码过期了还没登录过：下次启动换一个新的再发。 */
    @Test
    void firstPlatformAdminIsRemailedUntilSignedIn() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var email = uniqueEmail("unlucky-it");
        mail.failFor(email);

        bootstrap.configurePlatformAdmin(code, email, "Unlucky Admin", null);
        assertThat(mail.to(email)).isEmpty();
        var id = userByEmail(companyId, email);

        mail.recover(email);
        bootstrap.configurePlatformAdmin(code, email, "Unlucky Admin", null);
        assertThat(mail.to(email)).hasSize(1);
        var first = mail.tempPassword(email);

        // 发出去了、还没过期：不再换
        bootstrap.configurePlatformAdmin(code, email, "Unlucky Admin", null);
        assertThat(mail.to(email)).hasSize(1);

        // 过期了还没登录过：换一个新的再发，旧的作废
        jdbc.sql("UPDATE users SET temp_password_expires_at = now() - interval '1 minute' WHERE id = :id")
            .param("id", id).update();
        bootstrap.configurePlatformAdmin(code, email, "Unlucky Admin", null);
        assertThat(mail.to(email)).hasSize(2);
        var second = mail.tempPassword(email);
        assertThat(second).isNotEqualTo(first);
        assertThat(login("ua@" + code, second).status()).isEqualTo(200);

        // 登录过了：再过期也不管（他自己能找管理员）
        jdbc.sql("UPDATE users SET temp_password_expires_at = now() - interval '1 minute' WHERE id = :id")
            .param("id", id).update();
        bootstrap.configurePlatformAdmin(code, email, "Unlucky Admin", null);
        assertThat(mail.to(email)).hasSize(2);
    }

    @Test
    void firstPlatformAdminNotCreatedWhenCompanyHasAnAdmin() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var boss = person(code, "Existing Boss");
        accounts.makeSuperadmin(boss.id());
        var email = uniqueEmail("late-it");

        bootstrap.configurePlatformAdmin(code, email, "Late Admin", null);

        assertThat(mail.to(email)).isEmpty();
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE company_id = :c AND email = :e").param("c", companyId)
            .param("e", email).query(Long.class).single()).isZero();
    }

    @Test
    void firstPlatformAdminNotCreatedWithoutName() {
        var code = newCompanyCode();
        var companyId = accounts.company(code);
        var email = uniqueEmail("nameless-it");

        bootstrap.configurePlatformAdmin(code, email, "  ", null);
        bootstrap.configurePlatformAdmin(code, email, null, "itadmin");

        assertThat(mail.to(email)).isEmpty();
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE company_id = :c").param("c", companyId)
            .query(Long.class).single()).isZero();
    }

    /** 平台后台建的、还没登录过的超级管理员：启动时不动他（由管理员点重发），就算临时密码过期了。 */
    @Test
    void bootstrapLeavesConsoleCreatedAdminsAlone() {
        var platform = platformAdmin();
        var code = newCompanyCode();
        var email = uniqueEmail("console");
        var created = createCompany(platform, code, "Console Admin", email);
        var adminId = UUID.fromString(created.json().path("admin").path("userId").asString());
        jdbc.sql("UPDATE users SET temp_password_expires_at = now() - interval '1 minute' WHERE id = :id")
            .param("id", adminId).update();

        bootstrap.configurePlatformAdmin(code, email, "Console Admin", null);

        assertThat(mail.to(email)).hasSize(1);
        assertThat(flags(adminId)).isEqualTo("true:superadmin");
    }

    @Test
    void devAdminBootstrap() throws IOException {
        var file = Path.of("build/test-dev-admin.properties");
        assertThat(file).exists();
        var props = new Properties();
        try (Reader reader = Files.newBufferedReader(file)) {
            props.load(reader);
        }
        var password = props.getProperty("password");
        assertThat(password).isNotBlank();

        var device = client();
        var login = device.post("/api/auth/login", Map.of("username", "admin@dev", "password", password));

        assertThat(login.status()).as(login.body()).isEqualTo(200);
        var me = device.get("/api/me").json();
        assertThat(me.path("platformAdmin").asBoolean()).isTrue();
        assertThat(me.path("role").asString()).isEqualTo("superadmin");
        assertThat(me.path("mustChangePassword").asBoolean()).isFalse();
        assertThat(me.path("displayName").asString()).isEqualTo("Dev Admin");
        assertThat(me.path("email").asString()).isEqualTo("admin@dev.example.test");
        assertThat(device.get("/api/platform/companies").status()).isEqualTo(200);
        // 密码不出现在接口里
        assertThat(login.body() + device.get("/api/me").body()).doesNotContain(password);
    }

    @Test
    void devAdminRefusedUnderProdProfile(@TempDir Path dir) {
        var file = dir.resolve("dev-admin.properties");

        assertThat(bootstrap.ensureDevAdmin(file, true)).isFalse();

        assertThat(file).doesNotExist();
    }

    @Test
    void platformAdminEmailBootstrap() {
        var email = uniqueEmail("mingsoon");
        var id = accounts.legacy(email, "Configured Admin");
        // 别家公司里同一个邮箱的账号不受影响
        var elsewhere = accounts.employee(newCompanyCode(), "ms", email, "Somebody Else");

        bootstrap.promoteConfiguredAdmin("  " + email.toUpperCase(Locale.ROOT) + " ");
        bootstrap.promoteConfiguredAdmin(email);

        assertThat(flags(id)).isEqualTo("true:superadmin");
        assertThat(flags(elsewhere)).isEqualTo("false:null");
        var me = signedIn(email).get("/api/me").json();
        assertThat(me.path("platformAdmin").asBoolean()).isTrue();
        assertThat(me.path("role").asString()).isEqualTo("superadmin");
        // 没设或者找不到都不出错
        bootstrap.promoteConfiguredAdmin("");
        bootstrap.promoteConfiguredAdmin(uniqueEmail("nobody"));
    }

    // ---- 工具 ----

    /** 平台管理员：在自己的新公司里，已登录。 */
    record Platform(UUID id, UUID companyId, ApiClient client) {
    }

    private Platform platformAdmin() {
        var code = newCompanyCode();
        var person = person(code, "Platform Admin");
        accounts.makePlatformAdmin(person.id());
        return new Platform(person.id(), accounts.company(code), person.client());
    }

    private Person person(String code, String displayName) {
        var username = "u" + UUID.randomUUID().toString().substring(0, 8);
        var email = uniqueEmail(username);
        var id = accounts.employee(code, username, email, displayName);
        return new Person(id, username + "@" + code, email, signedIn(username + "@" + code));
    }

    private ApiClient.Response createCompany(Platform platform, String code, String adminName, String adminEmail) {
        return platform.client().post("/api/platform/companies", Map.of("code", code, "name", "Company " + code,
            "adminName", adminName, "adminEmail", adminEmail, "locale", "zh-CN"));
    }

    private ApiClient.Response login(String login, String password) {
        return client().post("/api/auth/login", Map.of("username", login, "password", password));
    }

    private List<String> actions(UUID companyId) {
        return jdbc.sql("SELECT action || ':' || actor_id FROM admin_actions WHERE company_id = :id ORDER BY id")
            .param("id", companyId).query(String.class).list();
    }

    private String emailOf(UUID userId) {
        return jdbc.sql("SELECT email FROM users WHERE id = :id").param("id", userId).query(String.class).single();
    }

    private UUID userByEmail(UUID companyId, String email) {
        return jdbc.sql("SELECT id FROM users WHERE company_id = :c AND email = :e").param("c", companyId)
            .param("e", email).query(UUID.class).single();
    }

    private String flags(UUID userId) {
        return jdbc.sql("SELECT platform_admin || ':' || coalesce(company_role, 'null') FROM users WHERE id = :id")
            .param("id", userId).query(String.class).single();
    }

    private static JsonNode find(JsonNode list, String code) {
        for (var e : list) {
            if (e.path("code").asString().equals(code)) {
                return e;
            }
        }
        throw new AssertionError("No company " + code + " in " + list);
    }

    private static List<String> ids(JsonNode list) {
        var result = new ArrayList<String>();
        list.forEach(e -> result.add(e.path("id").asString()));
        return result;
    }

    private static String newCompanyCode() {
        return "plat-" + UUID.randomUUID().toString().substring(0, 8);
    }
}
