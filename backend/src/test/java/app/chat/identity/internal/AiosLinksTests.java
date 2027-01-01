package app.chat.identity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.FakeAios;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/**
 * 部门跟着 AIOS（ADR-0042）：连上、对照、改名、新建、删除、拿不到名单、断开。每家只看得到自己商户的在 AiosMerchantsTests。
 * 每个测试用自己的一家公司和自己的 AIOS 集团，互相不影响；定时任务关着，直接调 syncAll。
 */
class AiosLinksTests extends IntegrationTest {

    @Autowired
    private AiosLinks links;

    @Autowired
    private JdbcClient jdbc;

    private String code;
    private String group;
    private String companyId;
    private ApiClient admin;
    private UUID bossId;
    /** start 刚连上、还没照对照表改时的部门 */
    private Map<String, String> matchedByName;

    @BeforeEach
    void company() {
        FakeAios.reset();
        code = "aios" + UUID.randomUUID().toString().substring(0, 8);
        group = "group-" + code;
        var email = uniqueEmail("boss");
        var id = accounts.elsewhere(code, email, "Boss");
        accounts.makeSuperadmin(id);
        accounts.makePlatformAdmin(id);
        bossId = id;
        companyId = accounts.companyOf(id).toString();
        admin = signedIn(email);
    }

    /** 共用的库：不留超级管理员，AdminBootstrapTests 要看到一个都没有（上次没过的类会排到它前面跑）。 */
    @AfterEach
    void noSuperAdminLeftBehind() {
        jdbc.sql("UPDATE users SET platform_admin = false WHERE id = :id").param("id", bossId).update();
    }

    @Test
    void matchedDepartmentsFollowAiosAndTheRestStay() {
        var tech = create("技术部", "TECHNOLOGY DEPARTMENT");
        var finance = create("财务部", "Account Department");
        create("设计部", "Design");
        var worker = workerIn("技术部");
        aios(dept("1", "IT Department"), dept("2", "account department"), dept("3", "Kitchen"));

        assertThat(state().path("link").isNull()).isTrue();
        expect(admin.get("/api/admin/aios/departments"), 409, "aios_not_linked");
        expect(match(Map.of(tech, "1")), 409, "aios_not_linked");

        // 财务部和 AIOS 的同名（大小写不同也算），连上就自动对上；技术部名字不一样，在对照表里对
        var started = start(Map.of(tech, "1", finance, "2"));
        assertThat(started.status()).as(started.body()).isEqualTo(200);
        assertThat(started.json().path("link").path("entityName").asString()).isEqualTo("Holdings");
        assertThat(matchedByName).containsEntry("account department", "财务部/2").containsEntry("TECHNOLOGY DEPARTMENT", "技术部/-");
        assertThat(started.json().path("page").asString()).endsWith("/system/core/organization");
        var catalog = admin.get("/api/admin/aios/departments");
        assertThat(catalog.status()).as(catalog.body()).isEqualTo(200);
        assertThat(catalog.json().path("departments").toString()).contains("Kitchen");
        assertThat(names()).containsExactlyInAnyOrderEntriesOf(Map.of("IT Department", "技术部/1", "account department", "财务部/2",
            "Design", "设计部/-", "Kitchen", "-/3"));
        assertThat(rowOf(tech).path("memberCount").asInt()).isEqualTo(1);
        assertThat(worker.get("/api/me").json().path("department").path("nameEn").asString()).isEqualTo("IT Department");
        assertThat(rowOf(finance).path("aiosId").asString()).isEqualTo("2");

        // 名字在 AIOS 改：交别的英文名不算数，中文名和图标照改
        var edited = admin.put("/api/admin/departments/" + tech, Map.of("nameZh", "科技部", "nameEn", "Mine", "icon", "💻"));
        assertThat(edited.status()).as(edited.body()).isEqualTo(200);
        assertThat(edited.json().path("nameEn").asString()).isEqualTo("IT Department");
        assertThat(edited.json().path("nameZh").asString()).isEqualTo("科技部");
        expect(admin.delete("/api/admin/departments/" + finance), 409, "department_from_aios");
        expect(admin.post("/api/admin/employees", Map.of("displayName", "New", "email", uniqueEmail("n"), "department", "Nowhere")),
            404, "department_not_found");
    }

    /** 连着 AIOS 也能在 chat 建部门：只在 chat，AIOS 的名单动不了它；AIOS 后来有了同名的就是同一个，人还在。 */
    @Test
    void departmentAddedInChatStaysUntilAiosHasOneWithTheSameName() {
        var a = create("甲", "A");
        aios(dept("1", "A"));
        assertThat(start(Map.of(a, "1")).status()).isEqualTo(200);

        var own = create("前台", "Front Desk");
        expect(admin.post("/api/admin/departments", Map.of("nameEn", "a")), 409, "department_name_taken");
        var worker = workerIn("前台");
        links.syncAll();
        assertThat(rowOf(own).path("aiosId").isNull()).isTrue();
        assertThat(admin.put("/api/admin/departments/" + own, Map.of("nameZh", "前台", "nameEn", "Reception")).json()
            .path("nameEn").asString()).isEqualTo("Reception");

        aios(dept("1", "A"), dept("2", "RECEPTION"));
        links.syncAll();
        assertThat(names()).containsExactlyInAnyOrderEntriesOf(Map.of("A", "甲/1", "RECEPTION", "前台/2"));
        assertThat(rowOf(own).path("memberCount").asInt()).isEqualTo(1);
        assertThat(worker.get("/api/me").json().path("department").path("id").asString()).isEqualTo(own.toString());

        // 里面没人的可以在 chat 删，AIOS 来的不行
        var spare = create("备用", "Spare");
        assertThat(admin.delete("/api/admin/departments/" + spare).status()).isEqualTo(204);
        expect(admin.delete("/api/admin/departments/" + a), 409, "department_from_aios");
    }

    @Test
    void renamesSwapsAndNewDepartmentsArriveWithTheNextList() throws Exception {
        var a = create("甲", "A");
        var b = create("乙", "B");
        var worker = workerIn("甲");
        aios(dept("1", "A"), dept("2", "B"));
        assertThat(start(Map.of(a, "1", b, "2")).status()).isEqualTo(200);

        try (var mine = StompTestClient.connect(port, worker)) {
            // 两个名字对调，又多一个和只在 chat 的中文名撞名的
            aios(dept("1", "B"), dept("2", "A"), dept("3", "甲"));
            links.syncAll();
            var me = mine.withinOneSecond("me.updated");
            assertThat(me).isNotNull();
            assertThat(me.path("data").path("department").path("nameEn").asString()).isEqualTo("B");
        }
        assertThat(rowOf(a).path("nameEn").asString()).isEqualTo("B");
        assertThat(rowOf(b).path("nameEn").asString()).isEqualTo("A");
        assertThat(names()).containsEntry("甲 (AIOS)", "-/3").hasSize(3);

        // 再拿到一样的名单什么都不变
        var before = names();
        links.syncAll();
        assertThat(names()).isEqualTo(before);
    }

    @Test
    void departmentsDeletedInAiosWaitForTheirPeople() {
        var full = create(null, "Full");
        var empty = create(null, "Empty");
        var other = create(null, "Other");
        var worker = workerIn("Full");
        aios(dept("1", "Full"), dept("2", "Empty"), dept("3", "Other"));
        start(Map.of(full, "1", empty, "2", other, "3"));

        aios(dept("3", "Other"));
        links.syncAll();
        assertThat(names()).containsOnlyKeys("Full", "Other");
        assertThat(rowOf(full).path("aiosGone").asBoolean()).isTrue();
        expect(admin.delete("/api/admin/departments/" + full), 409, "department_in_use");

        // AIOS 又建了同名的（编号是新的）：接回原来这个，人不动
        aios(dept("3", "Other"), dept("9", "Full"));
        links.syncAll();
        assertThat(rowOf(full).path("aiosGone").asBoolean()).isFalse();
        assertThat(rowOf(full).path("aiosId").asString()).isEqualTo("9");

        // 又删了，这次把人移走：下一次就没有了
        aios(dept("3", "Other"));
        links.syncAll();
        var id = worker.get("/api/me").json().path("id").asString();
        assertThat(admin.post("/api/admin/departments/" + other + "/members", Map.of("userIds", List.of(id), "from", full)).status())
            .isEqualTo(200);
        links.syncAll();
        assertThat(names()).containsOnlyKeys("Other");
    }

    @Test
    void nothingChangesWhileTheListCannotBeTrusted() {
        var a = create(null, "A");
        create(null, "Mine");
        aios(dept("1", "A"), dept("2", "B"));
        start(Map.of(a, "1"));
        var before = names();

        FakeAios.answers(500);
        syncExpecting("unreachable", before);
        FakeAios.answers(401);
        syncExpecting("key_rejected", before);
        FakeAios.answers(404);
        syncExpecting("not_ready", before);
        FakeAios.reset();
        FakeAios.answers("<html>maintenance</html>");
        syncExpecting("bad_answer", before);
        FakeAios.reset();
        syncExpecting("entity_missing", before);
        FakeAios.group(new FakeAios.Merchant("m", "Holdings", "disabled", true), group, "Holdings", List.of(), dept("1", "Renamed"));
        syncExpecting("merchant_disabled", before);
        expect(match(Map.of()), 503, "aios_merchant_disabled");
        aios();
        syncExpecting("empty_list", before);
        // 对照的时候拿不到，说清楚原因
        FakeAios.answers(401);
        expect(admin.get("/api/admin/aios/departments"), 503, "aios_key_rejected");
        expect(match(Map.of()), 503, "aios_key_rejected");

        FakeAios.answers(200);
        aios(dept("1", "A2"), dept("2", "B"));
        links.syncAll();
        assertThat(state().path("link").path("problem").isNull()).isTrue();
        assertThat(rowOf(a).path("nameEn").asString()).isEqualTo("A2");
    }

    @Test
    void theMatchesCanBeChangedAndTheLinkStopped() {
        var a = create(null, "A");
        var b = create(null, "B");
        aios(dept("1", "One"), dept("2", "Two"));
        start(Map.of(a, "1", b, "2"));

        // 对反了：换过来。再把 b 放回「只在 chat」，Two 就新建一个
        start(Map.of(a, "2", b, "1"));
        assertThat(rowOf(a).path("nameEn").asString()).isEqualTo("Two");
        assertThat(rowOf(b).path("nameEn").asString()).isEqualTo("One");

        expect(start(Map.of(a, "1", b, "1")), 400, "aios_match_twice");
        expect(start(Map.of(a, "gone")), 409, "aios_changed");
        expect(start(Map.of(UUID.randomUUID().toString(), "1")), 404, "department_not_found");

        assertThat(admin.delete("/api/platform/companies/" + companyId + "/aios").status()).isEqualTo(204);
        assertThat(admin.delete("/api/platform/companies/" + companyId + "/aios").status()).isEqualTo(204);
        assertThat(state().path("link").isNull()).isTrue();
        assertThat(names()).containsExactlyInAnyOrderEntriesOf(Map.of("One", "-/-", "Two", "-/-"));
        aios(dept("1", "Changed"));
        links.syncAll();
        assertThat(names()).containsOnlyKeys("One", "Two");
        assertThat(admin.delete("/api/admin/departments/" + a).status()).isEqualTo(204);
        create(null, "Back in chat");
    }

    /** 对错了的放回「只在 chat」：它的英文名已经是 AIOS 的了，不能因为同名又自动对回去 */
    @Test
    void aWrongMatchCanBeTakenBack() throws Exception {
        var hall = create("前厅部", "Front Of House");
        var worker = workerIn("前厅部");
        aios(dept("1", "Research"), dept("2", "Kitchen"));
        start(Map.of(hall, "1"));
        assertThat(rowOf(hall).path("nameEn").asString()).isEqualTo("Research");

        try (var mine = StompTestClient.connect(port, worker)) {
            assertThat(match(Map.of()).status()).isEqualTo(200);
            assertThat(mine.withinOneSecond("me.updated")).isNotNull();
        }
        // AIOS 的名字还给 AIOS 那个部门，人留在原来的部门里
        assertThat(rowOf(hall).path("aiosId").isNull()).isTrue();
        assertThat(rowOf(hall).path("nameEn").isNull()).isTrue();
        assertThat(rowOf(hall).path("memberCount").asInt()).isEqualTo(1);
        assertThat(names()).containsEntry("Research", "-/1").containsEntry("Kitchen", "-/2");

        var edited = admin.put("/api/admin/departments/" + hall, Map.of("nameZh", "前厅部", "nameEn", "Front Of House"));
        assertThat(edited.status()).as(edited.body()).isEqualTo(200);
        links.syncAll();
        assertThat(names()).containsExactlyInAnyOrderEntriesOf(
            Map.of("Front Of House", "前厅部/-", "Research", "-/1", "Kitchen", "-/2"));
    }

    @Test
    void anEmptyDepartmentAiosAddedGivesWayWhenMatchedToAnother() {
        var marketing = create("市场部", "Marketing");
        workerIn("市场部");
        var named = create(null, "Named");
        aios(dept("1", "Marketing Department"), dept("2", "Two"));
        start(Map.of(named, "2"));
        admin.put("/api/admin/departments/" + named, Map.of("nameZh", "有中文名"));
        assertThat(names()).containsOnlyKeys("Marketing", "Marketing Department", "Two");

        // 自动加进来的那个是空的，市场部对上以后它就没了；起过中文名的不删，变回「只在 chat」
        var again = start(Map.of(marketing, "1", named, "2"));
        assertThat(again.status()).as(again.body()).isEqualTo(200);
        assertThat(names()).containsExactlyInAnyOrderEntriesOf(
            Map.of("Marketing Department", "市场部/1", "Two", "有中文名/2"));
        assertThat(rowOf(marketing).path("memberCount").asInt()).isEqualTo(1);
        start(Map.of(marketing, "2"));
        assertThat(rowOf(named).path("aiosId").isNull()).isTrue();
        assertThat(rowOf(marketing).path("aiosId").asString()).isEqualTo("2");
    }

    @Test
    void theCompanyAdminMatchesAndOnlyTheSuperAdminLinks() {
        aios(dept("1", "A"));
        start(Map.of());
        var mine = onlyInChat("Mine");
        var email = uniqueEmail("plain");
        accounts.makeSuperadmin(accounts.elsewhere(code, email, "Company admin"));
        var companyAdmin = signedIn(email);
        var seen = companyAdmin.get("/api/admin/aios");
        assertThat(seen.status()).isEqualTo(200);
        assertThat(seen.json().path("link").path("entityName").asString()).isEqualTo("Holdings");
        assertThat(companyAdmin.get("/api/admin/aios/departments").json().path("departments")).hasSize(1);
        var matched = companyAdmin.put("/api/admin/aios", Map.of("matches", List.of(Map.of("departmentId", mine, "aiosId", "1"))));
        assertThat(matched.status()).as(matched.body()).isEqualTo(200);
        assertThat(rowOf(mine).path("nameEn").asString()).isEqualTo("A");
        assertThat(companyAdmin.get("/api/platform/aios").status()).isEqualTo(404);
        assertThat(companyAdmin.put("/api/platform/companies/" + companyId + "/aios", Map.of("entityId", group)).status()).isEqualTo(404);
        assertThat(companyAdmin.delete("/api/platform/companies/" + companyId + "/aios").status()).isEqualTo(404);

        // 别家公司的管理员看不出这家连着，普通员工没有这些接口
        var other = uniqueEmail("other");
        accounts.makeSuperadmin(accounts.elsewhere("x" + code, other, "Other admin"));
        var elsewhere = signedIn(other).get("/api/admin/aios").json();
        assertThat(elsewhere.path("link").isNull()).isTrue();
        assertThat(elsewhere.path("page").isNull()).isTrue();
        var worker = uniqueEmail("w");
        accounts.elsewhere(code, worker, "Worker");
        assertThat(signedIn(worker).get("/api/admin/aios").status()).isEqualTo(404);
    }

    // ---- 工具 ----

    private static FakeAios.Department dept(String id, String name) {
        return new FakeAios.Department(id, null, name, null);
    }

    private void aios(FakeAios.Department... departments) {
        FakeAios.departments(group, "Holdings", departments);
    }

    private String create(String zh, String en) {
        var made = admin.post("/api/admin/departments", Map.of("nameZh", zh == null ? "" : zh, "nameEn", en));
        assertThat(made.status()).as(made.body()).isEqualTo(201);
        return made.json().path("id").asString();
    }

    /** 连着 AIOS 时在 chat 建的：只在 chat。 */
    private String onlyInChat(String en) {
        return create(null, en);
    }

    private ApiClient workerIn(String department) {
        var email = uniqueEmail("w");
        var id = accounts.elsewhere(code, email, "Worker");
        assertThat(admin.put("/api/admin/employees/" + id + "/profile", Map.of("department", department)).status()).isEqualTo(200);
        return signedIn(email);
    }

    /** 还没连就先连上，再照这个对照。 */
    private ApiClient.Response start(Map<String, String> matches) {
        if (state().path("link").isNull()) {
            var linked = admin.put("/api/platform/companies/" + companyId + "/aios", Map.of("entityId", group));
            assertThat(linked.status()).as(linked.body()).isEqualTo(200);
            assertThat(linked.json().path("aios").path("entityName").asString()).isEqualTo("Holdings");
            matchedByName = new TreeMap<>(names());
        }
        return match(matches);
    }

    private ApiClient.Response match(Map<String, String> matches) {
        return admin.put("/api/admin/aios", Map.of("matches",
            matches.entrySet().stream().map(e -> Map.of("departmentId", e.getKey(), "aiosId", e.getValue())).toList()));
    }

    private JsonNode state() {
        return admin.get("/api/admin/aios").json();
    }

    private void syncExpecting(String problem, Map<String, String> names) {
        links.syncAll();
        assertThat(state().path("link").path("problem").asString()).isEqualTo(problem);
        assertThat(names()).isEqualTo(names);
    }

    /** 英文名 → 「中文名/AIOS 编号」 */
    private Map<String, String> names() {
        var result = new TreeMap<String, String>();
        for (var row : admin.get("/api/admin/departments").json()) {
            result.put(row.path("nameEn").asString(), (row.path("nameZh").isNull() ? "-" : row.path("nameZh").asString()) + "/"
                + (row.path("aiosId").isNull() ? "-" : row.path("aiosId").asString()));
        }
        return result;
    }

    private JsonNode rowOf(String id) {
        for (var row : admin.get("/api/admin/departments").json()) {
            if (row.path("id").asString().equals(id)) {
                return row;
            }
        }
        throw new AssertionError("No department " + id);
    }

    private static void expect(ApiClient.Response response, int status, String code) {
        assertThat(response.status()).as(response.body()).isEqualTo(status);
        assertThat(response.json().path("code").asString()).isEqualTo(code);
    }
}
