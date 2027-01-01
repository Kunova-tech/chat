package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.FakeAios;
import app.chat.support.IntegrationTest;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/**
 * 「公司」页（超级管理员，ADR-0025）：开公司（同时建第一个管理员，发临时密码）、停用和恢复公司、
 * 给公司加管理员、给还没换过密码的管理员重发临时密码。别人调这些接口一律 404。
 * 数据库是所有测试共用的：公司名字和邮箱都带随机的一段；不停用 kunzz。
 */
class PlatformTests extends IntegrationTest {

    private static final String NEW_PASSWORD = "My-own-password-1";

    @Autowired
    JdbcClient jdbc;

    @Test
    void othersGet404() {
        var plain = employee("Plain");
        var admin = companyAdmin();

        for (var client : List.of(plain, admin)) {
            assertThat(client.get("/api/platform/companies").status()).isEqualTo(404);
            // 在检查请求体之前就挡住：看不出接口在不在
            var bad = client.post("/api/platform/companies", Map.of());
            assertThat(bad.status()).isEqualTo(404);
            assertThat(bad.code()).isEqualTo("not_found");
        }
        assertThat(client().get("/api/platform/companies").status()).isEqualTo(401);
    }

    @Test
    void createCompanyAndItsAdminSignsInWithTempPassword() {
        var boss = platformAdmin();
        var name = companyName("Acme");
        var email = uniqueEmail("acme-admin");

        var res = create(boss, name, email);

        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var company = res.json().path("company");
        assertThat(company.path("name").asString()).isEqualTo(name);
        assertThat(company.path("employeeCount").asInt()).isEqualTo(1);
        assertThat(company.path("adminCount").asInt()).isEqualTo(1);
        assertThat(company.path("disabled").asBoolean()).isFalse();
        assertThat(company.path("own").asBoolean()).isFalse();
        assertThat(company.has("code")).isFalse();
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        assertThat(res.json().path("admin").path("email").asString()).isEqualTo(email);
        // 邮件写明是哪家公司的管理员，里面有临时密码
        assertThat(mail.last(email).text()).contains(name);
        var companyId = UUID.fromString(company.path("id").asString());
        assertThat(actions(companyId)).containsExactly("create_company", "aios_link_start", "add_company_admin");

        var device = signInWithTemp(email);
        var me = device.get("/api/me").json();
        assertThat(me.path("companyName").asString()).isEqualTo(name);
        assertThat(me.path("role").asString()).isEqualTo("superadmin");
        assertThat(me.path("platformAdmin").asBoolean()).isFalse();
        // 他是新公司的管理员：员工列表里只有他自己，看不到 kunzz 的人
        var employees = device.get("/api/admin/employees").json();
        assertThat(employees).hasSize(1);
        assertThat(employees.get(0).path("email").asString()).isEqualTo(email);
        // 他不是超级管理员
        assertThat(device.get("/api/platform/companies").status()).isEqualTo(404);

        var listed = find(boss.get("/api/platform/companies").json(), companyId.toString());
        assertThat(listed.path("name").asString()).isEqualTo(name);
        var own = boss.get("/api/platform/companies").json();
        var mine = jdbc.sql("SELECT id FROM companies WHERE code = 'kunzz'").query(UUID.class).single();
        assertThat(find(own, mine.toString()).path("own").asBoolean()).isTrue();
    }

    @Test
    void companyNamesAreUniqueIgnoringCaseAndSpaces() {
        var boss = platformAdmin();
        var name = companyName("Dup");
        assertThat(create(boss, name, uniqueEmail("dup1")).status()).isEqualTo(201);
        var email = uniqueEmail("dup2");

        var dup = create(boss, "  " + name.toUpperCase() + " ", email);

        assertThat(dup.status()).isEqualTo(409);
        assertThat(dup.code()).isEqualTo("company_name_taken");
        // 没有留下账号
        assertThat(count("SELECT count(*) FROM users WHERE email = :v", email)).isZero();
        assertThat(mail.to(email)).isEmpty();
    }

    @Test
    void adminEmailMustBeFreeInEveryCompany() {
        var boss = platformAdmin();
        var taken = uniqueEmail("taken");
        accounts.employee(taken, "Kunzz Person");
        var name = companyName("Taken");

        var res = create(boss, name, taken.toUpperCase());

        assertThat(res.status()).isEqualTo(409);
        assertThat(res.code()).isEqualTo("email_taken");
        // 公司也没建（同一个事务）
        assertThat(count("SELECT count(*) FROM companies WHERE name = :v", name)).isZero();
    }

    @Test
    void disableSignsEveryoneOutAndEnableLetsThemBackIn() {
        var boss = platformAdmin();
        var email = uniqueEmail("closing");
        var companyId = createdId(create(boss, companyName("Closing"), email));
        var device = signInWithTemp(email);
        assertThat(device.get("/api/me").status()).isEqualTo(200);

        var disable = boss.post("/api/platform/companies/" + companyId + "/disable", null);

        assertThat(disable.status()).as(disable.body()).isEqualTo(204);
        assertThat(device.get("/api/me").status()).isEqualTo(401);
        var login = login(client(), email, NEW_PASSWORD);
        assertThat(login.status()).isEqualTo(401);
        assertThat(login.code()).isEqualTo("invalid_credentials");
        assertThat(find(boss.get("/api/platform/companies").json(), companyId).path("disabled").asBoolean()).isTrue();
        // 停用了的公司不能加管理员
        var add = boss.post("/api/platform/companies/" + companyId + "/admins",
            Map.of("displayName", "Late", "email", uniqueEmail("late")));
        assertThat(add.status()).isEqualTo(409);
        assertThat(add.code()).isEqualTo("company_disabled");
        // 再停用一次也是 204
        assertThat(boss.post("/api/platform/companies/" + companyId + "/disable", null).status()).isEqualTo(204);

        var enable = boss.post("/api/platform/companies/" + companyId + "/enable", null);

        assertThat(enable.status()).isEqualTo(204);
        assertThat(login(client(), email, NEW_PASSWORD).status()).isEqualTo(200);
        assertThat(actions(UUID.fromString(companyId))).containsExactly("create_company", "aios_link_start", "add_company_admin",
            "disable_company", "enable_company");
    }

    @Test
    void cannotDisableOwnCompanyOrOneWithASuperAdmin() {
        var boss = platformAdmin();
        var kunzz = jdbc.sql("SELECT id FROM companies WHERE code = 'kunzz'").query(UUID.class).single();

        var own = boss.post("/api/platform/companies/" + kunzz + "/disable", null);

        assertThat(own.status()).isEqualTo(409);
        assertThat(own.code()).isEqualTo("cannot_disable_own_company");

        var email = uniqueEmail("other-super");
        var companyId = createdId(create(boss, companyName("Guarded"), email));
        var otherSuper = jdbc.sql("SELECT id FROM users WHERE email = :e").param("e", email).query(UUID.class).single();
        accounts.makePlatformAdmin(otherSuper);
        try {
            var guarded = boss.post("/api/platform/companies/" + companyId + "/disable", null);
            assertThat(guarded.status()).isEqualTo(409);
            assertThat(guarded.code()).isEqualTo("company_has_platform_admin");
        } finally {
            jdbc.sql("UPDATE users SET platform_admin = false WHERE id = :id").param("id", otherSuper).update();
        }
        var unknown = boss.post("/api/platform/companies/" + UUID.randomUUID() + "/disable", null);
        assertThat(unknown.status()).isEqualTo(404);
        assertThat(unknown.code()).isEqualTo("company_not_found");
        assertThat(boss.get("/api/platform/companies/not-a-uuid/admins").code()).isEqualTo("company_not_found");
    }

    @Test
    void addAdminAndResendTempPasswordUntilItIsChanged() {
        var boss = platformAdmin();
        var first = uniqueEmail("first-admin");
        var companyId = createdId(create(boss, companyName("Grow"), first));
        var second = uniqueEmail("second-admin");

        var add = boss.post("/api/platform/companies/" + companyId + "/admins",
            Map.of("displayName", "Second Admin", "email", second));

        assertThat(add.status()).as(add.body()).isEqualTo(201);
        // 部门来自 AIOS：那边没有的写不进来，账号也不建
        var nowhere = uniqueEmail("nowhere");
        assertThat(boss.post("/api/platform/companies/" + companyId + "/admins",
            Map.of("displayName", "Nowhere", "email", nowhere, "department", "hr")).code()).isEqualTo("department_not_found");
        assertThat(count("SELECT count(*) FROM users WHERE email = :v", nowhere)).isZero();
        assertThat(add.json().path("mailSent").asBoolean()).isTrue();
        var secondId = add.json().path("admin").path("id").asString();
        var admins = boss.get("/api/platform/companies/" + companyId + "/admins").json();
        assertThat(admins).hasSize(2);
        assertThat(admins.get(1).path("passwordSet").asBoolean()).isFalse();
        // 只给名字、邮箱和状态，没有电话、部门
        assertThat(admins.get(1).has("phone")).isFalse();
        assertThat(admins.get(1).has("department")).isFalse();

        var oldTemp = mail.tempPassword(second);
        var resend = boss.post("/api/platform/companies/" + companyId + "/admins/" + secondId + "/send-temp-password",
            null);
        assertThat(resend.status()).as(resend.body()).isEqualTo(200);
        assertThat(resend.json().path("mailSent").asBoolean()).isTrue();
        var newTemp = mail.tempPassword(second);
        assertThat(newTemp).isNotEqualTo(oldTemp);
        assertThat(login(client(), second, oldTemp).status()).isEqualTo(401);

        signInWithTemp(second);
        var again = boss.post("/api/platform/companies/" + companyId + "/admins/" + secondId + "/send-temp-password",
            null);
        assertThat(again.status()).isEqualTo(409);
        assertThat(again.code()).isEqualTo("password_already_set");

        var nobody = boss.post("/api/platform/companies/" + companyId + "/admins/" + UUID.randomUUID()
            + "/send-temp-password", null);
        assertThat(nobody.status()).isEqualTo(404);
        assertThat(nobody.code()).isEqualTo("admin_not_found");

        var dup = boss.post("/api/platform/companies/" + companyId + "/admins",
            Map.of("displayName", "Dup", "email", first));
        assertThat(dup.status()).isEqualTo(409);
        assertThat(dup.code()).isEqualTo("email_taken");
        assertThat(actions(UUID.fromString(companyId))).containsExactly("create_company", "aios_link_start", "add_company_admin",
            "add_company_admin", "send_temp_password");
    }

    @Test
    void superAdminGrantsAndRevokesSuperAdminForOwnColleagues() {
        var boss = platformAdmin();
        var email = uniqueEmail("next-boss");
        var colleague = accounts.employee(email, "Next Boss");
        var path = "/api/platform/super-admins/" + colleague;

        // 普通员工、公司管理员都调不了（404，看不出接口在不在）
        assertThat(employee("Plain").put(path, null).status()).isEqualTo(404);
        assertThat(companyAdmin().put(path, null).status()).isEqualTo(404);

        assertThat(boss.put(path, null).status()).isEqualTo(204);
        assertThat(boss.put(path, null).status()).isEqualTo(204);
        var next = signedIn(email);
        assertThat(next.get("/api/me").json().path("platformAdmin").asBoolean()).isTrue();
        // 新的超级管理员也能开公司
        assertThat(next.get("/api/platform/companies").status()).isEqualTo(200);

        assertThat(boss.delete(path).status()).isEqualTo(204);
        assertThat(next.get("/api/me").json().path("platformAdmin").asBoolean()).isFalse();
        assertThat(next.get("/api/platform/companies").status()).isEqualTo(404);
        assertThat(boss.delete(path).status()).isEqualTo(204);

        var kunzz = jdbc.sql("SELECT id FROM companies WHERE code = 'kunzz'").query(UUID.class).single();
        assertThat(actions(kunzz).stream().filter(a -> a.endsWith("_platform_admin")))
            .containsSubsequence("grant_platform_admin", "revoke_platform_admin");
    }

    @Test
    void superAdminCannotRemoveSelfOrTouchOtherCompaniesOrDisabledPeople() {
        var boss = platformAdmin();
        var myId = boss.get("/api/me").json().path("id").asString();

        assertThat(boss.put("/api/platform/super-admins/" + myId, null).status()).isEqualTo(204);
        var self = boss.delete("/api/platform/super-admins/" + myId);
        assertThat(self.status()).isEqualTo(409);
        assertThat(self.code()).isEqualTo("cannot_target_self");

        // 别家公司的人：和不存在的一样
        var outsider = uniqueEmail("outsider");
        create(boss, companyName("Elsewhere"), outsider);
        var outsiderId = jdbc.sql("SELECT id FROM users WHERE email = :e").param("e", outsider).query(UUID.class).single();
        var other = boss.put("/api/platform/super-admins/" + outsiderId, null);
        assertThat(other.status()).isEqualTo(404);
        assertThat(other.code()).isEqualTo("employee_not_found");
        assertThat(boss.put("/api/platform/super-admins/" + UUID.randomUUID(), null).code()).isEqualTo("employee_not_found");
        assertThat(boss.put("/api/platform/super-admins/not-a-uuid", null).code()).isEqualTo("employee_not_found");

        var gone = accounts.employee(uniqueEmail("gone"), "Gone");
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", gone).update();
        var disabled = boss.put("/api/platform/super-admins/" + gone, null);
        assertThat(disabled.status()).isEqualTo(409);
        assertThat(disabled.code()).isEqualTo("employee_disabled");
    }

    // ---- 工具 ----

    @Test
    void removeAnAdminButNeverTheLastOneOrASuperAdmin() {
        var boss = platformAdmin();
        var first = uniqueEmail("keep-admin");
        var companyId = createdId(create(boss, companyName("Trim"), first));
        var list = "/api/platform/companies/" + companyId + "/admins";
        var admins = list + "/";
        var firstId = boss.get(list).json().get(0).path("id").asString();

        // 只有一个管理员：不能取消，不然这家公司就没人管了
        var last = boss.delete(admins + firstId);
        assertThat(last.status()).as(last.body()).isEqualTo(409);
        assertThat(last.code()).isEqualTo("last_superadmin");

        var add = boss.post(list, Map.of("displayName", "Second Admin", "email", uniqueEmail("second")));
        var secondId = add.json().path("admin").path("id").asString();
        var removed = boss.delete(admins + secondId);
        assertThat(removed.status()).as(removed.body()).isEqualTo(204);
        // 变回普通员工：账号还在，只是不在管理员名单里
        assertThat(boss.get(list).json()).hasSize(1);
        assertThat(count("SELECT count(*) FROM users WHERE id = CAST(:v AS uuid) AND status = 'active' AND company_role IS NULL",
            secondId)).isEqualTo(1);
        // 已经不是管理员了：和不存在的一样
        assertThat(boss.delete(admins + secondId).code()).isEqualTo("admin_not_found");
        assertThat(boss.delete(admins + UUID.randomUUID()).status()).isEqualTo(404);

        // 超级管理员受保护
        var third = boss.post(list, Map.of("displayName", "Third", "email", uniqueEmail("third")));
        var thirdId = third.json().path("admin").path("id").asString();
        accounts.makePlatformAdmin(UUID.fromString(thirdId));
        var guarded = boss.delete(admins + thirdId);
        assertThat(guarded.status()).isEqualTo(409);
        assertThat(guarded.code()).isEqualTo("cannot_target_platform_admin");

        // 公司管理员（不是超级管理员）调不到这个接口
        assertThat(companyAdmin().delete(admins + firstId).status()).isEqualTo(404);
        assertThat(actions(UUID.fromString(companyId))).containsExactly("create_company", "aios_link_start", "add_company_admin",
            "add_company_admin", "revoke_superadmin", "add_company_admin");
    }

    /** kunzz 里一个超级管理员（随机邮箱），返回已登录的客户端。 */
    private ApiClient platformAdmin() {
        var email = uniqueEmail("super");
        var id = accounts.employee(email, "Super Admin");
        accounts.makePlatformAdmin(id);
        return signedIn(email);
    }

    private static String companyName(String prefix) {
        return prefix + " " + UUID.randomUUID().toString().substring(0, 8);
    }

    private static ApiClient.Response create(ApiClient boss, String name, String adminEmail) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        body.put("adminName", "Admin of " + name);
        body.put("adminEmail", adminEmail);
        body.put("adminPhone", "+60 12-345 6789");
        // 新公司只能从 AIOS 的集团或公司开（开通的规矩在 AiosMerchantsTests）
        var entityId = UUID.randomUUID().toString();
        FakeAios.departments(entityId, name);
        body.put("aiosEntityId", entityId);
        return boss.post("/api/platform/companies", body);
    }

    private static String createdId(ApiClient.Response res) {
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("company").path("id").asString();
    }

    /** 用邮件里的临时密码登录，换成 NEW_PASSWORD，返回已登录的客户端。 */
    private ApiClient signInWithTemp(String email) {
        var device = client();
        var login = login(device, email, mail.tempPassword(email));
        assertThat(login.status()).as(login.body()).isEqualTo(200);
        assertThat(login.json().path("mustChangePassword").asBoolean()).isTrue();
        var set = device.post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD));
        assertThat(set.status()).as(set.body()).isEqualTo(204);
        return device;
    }

    private static ApiClient.Response login(ApiClient client, String email, String password) {
        return client.post("/api/auth/login", Map.of("email", email, "password", password));
    }

    private List<String> actions(UUID companyId) {
        return jdbc.sql("SELECT action FROM admin_actions WHERE company_id = :c AND team_id IS NULL ORDER BY id")
            .param("c", companyId).query(String.class).list();
    }

    private long count(String sql, String value) {
        return jdbc.sql(sql).param("v", value).query(Long.class).single();
    }

    private static JsonNode find(JsonNode list, String id) {
        for (var e : list) {
            if (e.path("id").asString().equals(id)) {
                return e;
            }
        }
        throw new AssertionError("not in list: " + id);
    }
}
