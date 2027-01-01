package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.FakeAios;
import app.chat.support.FakeAios.Department;
import app.chat.support.FakeAios.Merchant;
import app.chat.support.IntegrationTest;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/**
 * AIOS 有很多商户（ADR-0042「多个商户」）：chat 的公司只从 AIOS 的集团或公司开，部门自己进来；
 * 一家公司永远只拿、只看得到自己连着的那一个，别的商户连名字都看不到。
 * 晨光（一个集团，两家店）和北湾（一家公司）都是假的。
 */
class AiosMerchantsTests extends IntegrationTest {

    private static final String NEW_PASSWORD = "My-own-password-1";

    @Autowired
    private AiosLinks links;

    @Autowired
    private JdbcClient jdbc;

    private String tag;
    private Merchant morning;
    private Merchant bay;
    private String group;
    private String bakery;
    private ApiClient boss;

    @BeforeEach
    void twoMerchants() {
        FakeAios.reset();
        // 每个测试自己的一份：别的测试连着的公司不算在「只问自己的」里
        jdbc.sql("DELETE FROM aios_links").update();
        tag = UUID.randomUUID().toString().substring(0, 8);
        morning = new Merchant("m1-" + tag, "Morning " + tag, "active", false);
        bay = new Merchant("m2-" + tag, "Bay " + tag, "active", false);
        group = "g1-" + tag;
        bakery = "c2-" + tag;
        morning(new Department("d1", null, "Finance", null), new Department("d2", null, "Kitchen", "Lakeside"),
            new Department("d3", null, "Kitchen", "Airport"));
        FakeAios.company(bay, bakery, "Bay Bakery " + tag, new Department("d9", null, "Secret Oven", null));
        var email = uniqueEmail("super");
        accounts.makePlatformAdmin(accounts.employee(email, "Super Admin"));
        boss = signedIn(email);
    }

    @Test
    void openingAGroupBringsItsDepartmentsIn() {
        var before = boss.get("/api/platform/aios").json();
        assertThat(before.path("configured").asBoolean()).isTrue();
        var listed = merchant(before, morning);
        assertThat(listed.path("status").asString()).isEqualTo("active");
        assertThat(listed.path("entities").get(0).path("companies").toString()).isEqualTo("[\"Lakeside\",\"Airport\"]");
        assertThat(listed.path("entities").get(0).path("departmentCount").asInt()).isEqualTo(3);
        assertThat(listed.path("entities").get(0).path("companyId").isNull()).isTrue();

        var email = uniqueEmail("mei");
        var opened = open(group, "Morning Group " + tag, email);
        assertThat(opened.status()).as(opened.body()).isEqualTo(201);
        var aios = opened.json().path("company").path("aios");
        assertThat(aios.path("merchantName").asString()).isEqualTo(morning.name());
        assertThat(aios.path("entityType").asString()).isEqualTo("group");
        assertThat(aios.path("departmentCount").asInt()).isEqualTo(3);
        var companyId = opened.json().path("company").path("id").asString();
        assertThat(merchant(boss.get("/api/platform/aios").json(), morning).path("entities").get(0).path("companyId").asString())
            .isEqualTo(companyId);

        // 店的部门前面写着是哪一家，两个厨房不会撞名
        var mei = signInWithTemp(email);
        assertThat(names(mei)).containsExactly("Airport · Kitchen", "Finance", "Lakeside · Kitchen");
        assertThat(rowNamed(mei, "Lakeside · Kitchen").path("aiosCompany").asString()).isEqualTo("Lakeside");
        assertThat(rowNamed(mei, "Finance").path("aiosCompany").isNull()).isTrue();

        // AIOS 加了采购部、多开了一家店
        morning(new Department("d1", null, "Finance", null), new Department("d2", null, "Kitchen", "Lakeside"),
            new Department("d3", null, "Kitchen", "Airport"), new Department("d4", null, "Purchasing", null),
            new Department("d5", null, "Service", "Beach"));
        links.syncAll();
        assertThat(names(mei)).contains("Purchasing", "Beach · Service").hasSize(5);
    }

    @Test
    void aCompanyNeverAsksForOrSeesAnotherMerchant() {
        var meiEmail = uniqueEmail("mei");
        var bayEmail = uniqueEmail("bay");
        assertThat(open(group, "Morning Group " + tag, meiEmail).status()).isEqualTo(201);
        assertThat(FakeAios.lists()).as("开一家只拿那一家的").containsOnly("/entities/" + group);
        FakeAios.forgetLists();
        assertThat(open(bakery, "Bay Bakery " + tag, bayEmail).status()).isEqualTo(201);
        var mei = signInWithTemp(meiEmail);
        var bayAdmin = signInWithTemp(bayEmail);

        // 每分钟那次：各问各的，没有一次要全部商户的名单
        FakeAios.forgetLists();
        links.syncAll();
        assertThat(FakeAios.lists()).containsExactlyInAnyOrder("/entities/" + group, "/entities/" + bakery);

        FakeAios.forgetLists();
        for (var path : List.of("/api/admin/aios", "/api/admin/aios/departments", "/api/admin/departments", "/api/admin/employees",
            "/api/me", "/api/users/search?q=Bay", "/api/chats")) {
            assertThat(mei.get(path).body()).as(path).doesNotContain("Bay", "Secret Oven", bakery, bay.id());
            assertThat(bayAdmin.get(path).body()).as(path).doesNotContain("Morning", "Lakeside", "Airport", group, morning.id());
        }
        assertThat(FakeAios.lists()).containsOnly("/entities/" + group, "/entities/" + bakery);
        assertThat(mei.get("/api/admin/aios/departments").json().path("departments")).hasSize(3);

        // 只有超级管理员的接口才看得到所有商户，公司管理员连有没有这个接口都看不出来
        for (var admin : List.of(mei, bayAdmin)) {
            expect(admin.get("/api/platform/aios"), 404, "not_found");
            expect(admin.get("/api/platform/companies"), 404, "not_found");
        }

        // 硬填别家的部门编号、带上别家的集团编号，都不行
        var finance = rowNamed(mei, "Finance").path("id").asString();
        expect(mei.put("/api/admin/aios", Map.of("entityId", bakery, "matches",
            List.of(Map.of("departmentId", finance, "aiosId", "d9")))), 409, "aios_changed");
        assertThat(names(mei)).doesNotContain("Secret Oven");
        var oven = rowNamed(bayAdmin, "Secret Oven").path("id").asString();
        expect(mei.put("/api/admin/aios", Map.of("matches", List.of(Map.of("departmentId", oven, "aiosId", "d1")))),
            404, "department_not_found");
        assertThat(names(bayAdmin)).containsExactly("Secret Oven");

        // 一家的商户停用了，另一家照常更新
        FakeAios.company(new Merchant(bay.id(), bay.name(), "disabled", false), bakery, "Bay Bakery " + tag);
        morning(new Department("d1", null, "Accounts", null));
        links.syncAll();
        assertThat(names(mei)).containsExactly("Accounts");
        assertThat(names(bayAdmin)).containsExactly("Secret Oven");
    }

    /** AIOS 最早的那个商户没走过激活，一直是 pending，可是部门早就建好了在用。 */
    @Test
    void aMerchantThatWasNeverActivatedButHasDepartmentsCanBeOpened() {
        var name = "Oldest Group " + tag;
        var oldest = new Merchant(morning.id(), morning.name(), "pending", true);
        FakeAios.group(oldest, group, name, List.of("Outlet"), new Department("d1", null, "Finance", null), new Department("d2", null, "Kitchen", "Outlet"));
        var email = uniqueEmail("a");
        assertThat(open(group, name, email).status()).isEqualTo(201);
        var admin = signInWithTemp(email);
        assertThat(names(admin)).containsExactlyInAnyOrder("Finance", "Outlet · Kitchen");
        links.syncAll();
        assertThat(admin.get("/api/admin/aios").json().path("link").path("problem").isNull()).as("pending 不是问题").isTrue();
    }

    @Test
    void aGroupIsOpenedOnceAndOnlyWhenItsMerchantIsActive() {
        var name = "Morning Group " + tag;
        expect(open(null, name, uniqueEmail("a")), 400, "aios_entity_required");
        expect(open("no-such", name, uniqueEmail("a")), 409, "aios_changed");
        // 商户自己的编号不是集团
        expect(open(morning.id(), name, uniqueEmail("a")), 409, "aios_changed");
        FakeAios.group(new Merchant(morning.id(), morning.name(), "pending", false), group, name, List.of());
        expect(open(group, name, uniqueEmail("a")), 409, "aios_merchant_not_active");
        FakeAios.group(new Merchant(morning.id(), morning.name(), "disabled", false), group, name, List.of(), new Department("d1", null, "Finance", null));
        expect(open(group, name, uniqueEmail("a")), 409, "aios_merchant_not_active");
        morning();
        assertThat(open(group, name, uniqueEmail("a")).status()).as("还没建部门也能开").isEqualTo(201);

        var email = uniqueEmail("b");
        expect(open(group, "Another " + tag, email), 409, "aios_entity_taken");
        assertThat(jdbc.sql("SELECT count(*) FROM companies WHERE name = :n").param("n", "Another " + tag).query(Long.class).single()).isZero();
        assertThat(mail.to(email)).isEmpty();

        // 还没建部门的空名单不算出错，建好以后自己进来
        links.syncAll();
        assertThat(companyOf(group).path("aios").path("problem").isNull()).isTrue();
        morning(new Department("d1", null, "Finance", null));
        links.syncAll();
        assertThat(companyOf(group).path("aios").path("departmentCount").asInt()).isEqualTo(1);

        FakeAios.answers(401);
        expect(open(bakery, "Bay " + tag, uniqueEmail("c")), 503, "aios_key_rejected");
        var down = boss.get("/api/platform/aios");
        assertThat(down.status()).isEqualTo(200);
        assertThat(down.json().path("problem").asString()).isEqualTo("key_rejected");
        assertThat(down.json().path("merchants")).isEmpty();
    }

    @Test
    void aDisabledMerchantOnlyWarns() {
        var email = uniqueEmail("mei");
        open(group, "Morning Group " + tag, email);
        var mei = signInWithTemp(email);
        var companyId = companyOf(group).path("id").asString();

        FakeAios.group(new Merchant(morning.id(), morning.name(), "disabled", false), group, "Morning Group", List.of());
        links.syncAll();
        assertThat(companyOf(group).path("aios").path("problem").asString()).isEqualTo("merchant_disabled");
        assertThat(companyOf(group).path("aios").path("problemSeen").asBoolean()).isFalse();
        assertThat(companyOf(group).path("disabled").asBoolean()).isFalse();
        assertThat(names(mei)).hasSize(3);

        assertThat(boss.post("/api/platform/companies/" + companyId + "/aios/keep", null).status()).isEqualTo(204);
        links.syncAll();
        assertThat(companyOf(group).path("aios").path("problemSeen").asBoolean()).as("同一个问题不再提醒").isTrue();
        FakeAios.remove(group);
        links.syncAll();
        assertThat(companyOf(group).path("aios").path("problem").asString()).isEqualTo("entity_missing");
        assertThat(companyOf(group).path("aios").path("problemSeen").asBoolean()).as("换了一种问题又提醒").isFalse();

        // 又启用了：自己恢复。停用的公司不再去问 AIOS
        morning(new Department("d1", null, "Finance", null));
        links.syncAll();
        assertThat(companyOf(group).path("aios").path("problem").isNull()).isTrue();
        boss.post("/api/platform/companies/" + companyId + "/disable", null);
        FakeAios.forgetLists();
        links.syncAll();
        assertThat(FakeAios.lists()).isEmpty();
    }

    @Test
    void anOlderCompanyIsConnectedWithoutLosingItsDepartments() {
        var code = "old" + tag;
        var email = uniqueEmail("old");
        var id = accounts.elsewhere(code, email, "Old admin");
        accounts.makeSuperadmin(id);
        var old = signedIn(email);
        old.post("/api/admin/departments", Map.of("nameZh", "财务部", "nameEn", "finance"));
        old.post("/api/admin/departments", Map.of("nameZh", "设计部", "nameEn", "Design"));
        var companyId = accounts.companyOf(id).toString();
        var link = "/api/platform/companies/" + companyId + "/aios";

        var linked = boss.put(link, Map.of("entityId", group));
        assertThat(linked.status()).as(linked.body()).isEqualTo(200);
        assertThat(names(old)).containsExactly("Airport · Kitchen", "Design", "Finance", "Lakeside · Kitchen");
        assertThat(rowNamed(old, "Finance").path("nameZh").asString()).isEqualTo("财务部");
        expect(boss.put(link, Map.of("entityId", bakery)), 409, "aios_already_linked");
        expect(open(group, "Twice " + tag, uniqueEmail("x")), 409, "aios_entity_taken");

        // 断开以后别家才能连
        assertThat(boss.delete(link).status()).isEqualTo(204);
        assertThat(boss.get("/api/platform/companies").json().findValues("aios")).isNotEmpty();
        assertThat(names(old)).hasSize(4);
        assertThat(rowNamed(old, "Lakeside · Kitchen").path("aiosCompany").isNull()).isTrue();
        assertThat(open(group, "Morning Group " + tag, uniqueEmail("y")).status()).isEqualTo(201);
        expect(boss.put(link, Map.of("entityId", group)), 409, "aios_entity_taken");
        expect(boss.put("/api/platform/companies/" + UUID.randomUUID() + "/aios", Map.of("entityId", bakery)), 404, "company_not_found");
    }

    @Test
    void oneBrokenAnswerDoesNotStopTheOthers() {
        open(group, "Morning Group " + tag, uniqueEmail("a"));
        open(bakery, "Bay Bakery " + tag, uniqueEmail("b"));
        FakeAios.remove(group);
        FakeAios.company(bay, bakery, "Bay Bakery " + tag, new Department("d9", null, "Oven", null));
        links.syncAll();
        assertThat(companyOf(group).path("aios").path("problem").asString()).isEqualTo("entity_missing");
        assertThat(companyOf(bakery).path("aios").path("problem").isNull()).isTrue();

        // 密钥不对：别家的也一样，问一次就够
        FakeAios.answers(401);
        FakeAios.forgetLists();
        links.syncAll();
        assertThat(FakeAios.lists()).hasSize(1);
        assertThat(companyOf(group).path("aios").path("problem").asString()).isEqualTo("key_rejected");
        assertThat(companyOf(bakery).path("aios").path("problem").asString()).isEqualTo("key_rejected");
    }

    @Test
    void longOutletNamesMakeRoomForTheDepartment() {
        var full = AiosNames.full(new AiosClient.Department("1", null, "Human Resource Department", "x".repeat(80)));
        assertThat(full).hasSize(64).endsWith(" · Human Resource Department");
        assertThat(AiosNames.full(new AiosClient.Department("1", null, "y".repeat(80), "Lakeside"))).hasSize(64).startsWith("Lakeside · y");
    }

    // ---- 工具 ----

    private void morning(Department... departments) {
        FakeAios.group(morning, group, "Morning Group " + tag, List.of("Lakeside", "Airport"), departments);
    }

    private ApiClient.Response open(String entityId, String name, String adminEmail) {
        var body = new HashMap<String, Object>(Map.of("name", name, "adminName", "Admin", "adminEmail", adminEmail));
        if (entityId != null) {
            body.put("aiosEntityId", entityId);
        }
        return boss.post("/api/platform/companies", body);
    }

    private static JsonNode merchant(JsonNode directory, Merchant merchant) {
        for (var m : directory.path("merchants")) {
            if (m.path("id").asString().equals(merchant.id())) {
                return m;
            }
        }
        throw new AssertionError("No merchant " + merchant.name());
    }

    private JsonNode companyOf(String entityId) {
        for (var c : boss.get("/api/platform/companies").json()) {
            if (entityId.equals(c.path("aios").path("entityId").asString(""))) {
                return c;
            }
        }
        throw new AssertionError("No company for " + entityId);
    }

    private static List<String> names(ApiClient admin) {
        return admin.get("/api/admin/departments").json().valueStream().map(d -> d.path("nameEn").asString()).sorted().toList();
    }

    private static JsonNode rowNamed(ApiClient admin, String name) {
        for (var row : admin.get("/api/admin/departments").json()) {
            if (row.path("nameEn").asString().equals(name)) {
                return row;
            }
        }
        throw new AssertionError("No department " + name);
    }

    private ApiClient signInWithTemp(String email) {
        var device = client();
        assertThat(device.post("/api/auth/login", Map.of("email", email, "password", mail.tempPassword(email))).status()).isEqualTo(200);
        var changed = device.post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD));
        assertThat(changed.status()).as(changed.body()).isLessThan(300);
        return device;
    }

    private static void expect(ApiClient.Response response, int status, String code) {
        assertThat(response.status()).as(response.body()).isEqualTo(status);
        assertThat(response.json().path("code").asString()).isEqualTo(code);
    }
}
