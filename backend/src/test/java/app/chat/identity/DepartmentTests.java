package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * 管理后台「部门」页（ADR-0026）：部门有中文名、英文名（至少一个），管理员增、改、删；
 * 添加员工、改资料时交部门名，认中文名或英文名，没有就新建；改名推给部门里的人和同事；有人的部门不能删。
 * 测试共用一家公司，名字都带随机后缀，免得撞上别的测试建的部门。
 */
class DepartmentTests extends IntegrationTest {

    record Person(UUID id, String email, ApiClient client) {
    }

    @Test
    void adminCreatesRenamesAndDeletesDepartments() {
        var admin = admin();
        var tag = tag();

        var created = admin.client().post("/api/admin/departments", Map.of("nameZh", " 采购部" + tag + " ", "nameEn", ""));
        assertThat(created.status()).as(created.body()).isEqualTo(201);
        var id = created.json().path("id").asString();
        assertThat(created.json().path("nameZh").asString()).isEqualTo("采购部" + tag);
        assertThat(created.json().path("nameEn").isNull()).isTrue();
        assertThat(created.json().path("memberCount").asInt()).isZero();

        var renamed = admin.client().put("/api/admin/departments/" + id,
            Map.of("nameZh", "采购部" + tag, "nameEn", "Purchasing " + tag));
        assertThat(renamed.status()).as(renamed.body()).isEqualTo(200);
        assertThat(renamed.json().path("nameEn").asString()).isEqualTo("Purchasing " + tag);
        assertThat(find(admin.client().get("/api/admin/departments").json(), id).path("nameZh").asString())
            .isEqualTo("采购部" + tag);

        assertThat(admin.client().delete("/api/admin/departments/" + id).status()).isEqualTo(204);
        assertThat(admin.client().delete("/api/admin/departments/" + id).status()).isEqualTo(404);
    }

    @Test
    void namesAreCheckedAndUniqueInTheCompany() {
        var admin = admin();
        var tag = tag();

        assertThat(admin.client().post("/api/admin/departments", Map.of("nameZh", " ", "nameEn", "")).status())
            .isEqualTo(400);
        assertThat(admin.client().post("/api/admin/departments", Map.of("nameEn", "d".repeat(65))).status())
            .isEqualTo(400);
        assertThat(admin.client().post("/api/admin/departments", Map.of("nameEn", "Sales " + tag)).status())
            .isEqualTo(201);
        // 大小写不同也算重名
        var dup = admin.client().post("/api/admin/departments", Map.of("nameEn", "SALES " + tag));
        assertThat(dup.status()).isEqualTo(409);
        assertThat(dup.json().path("code").asString()).isEqualTo("department_name_taken");
    }

    @Test
    void employeesPickDepartmentsByEitherName() {
        var admin = admin();
        var worker = person("Dept Worker");
        var tag = tag();
        var dept = admin.client().post("/api/admin/departments", Map.of("nameZh", "仓库部" + tag, "nameEn", "Warehouse " + tag))
            .json().path("id").asString();
        var path = "/api/admin/employees/" + worker.id() + "/profile";

        // 交中文名、英文名（大小写不同）都挂到同一个部门
        var byZh = admin.client().put(path, Map.of("department", "仓库部" + tag));
        assertThat(byZh.status()).as(byZh.body()).isEqualTo(200);
        assertThat(byZh.json().path("department").path("id").asString()).isEqualTo(dept);
        assertThat(byZh.json().path("department").path("nameEn").asString()).isEqualTo("Warehouse " + tag);
        var byEn = admin.client().put(path, Map.of("department", "warehouse " + tag));
        assertThat(byEn.json().path("department").path("id").asString()).isEqualTo(dept);

        // 有人的部门不能删
        var inUse = admin.client().delete("/api/admin/departments/" + dept);
        assertThat(inUse.status()).isEqualTo(409);
        assertThat(inUse.json().path("code").asString()).isEqualTo("department_in_use");
        assertThat(find(admin.client().get("/api/admin/departments").json(), dept).path("memberCount").asInt()).isEqualTo(1);

        // 没有的名字新建一个：有中文字的当中文名
        var fresh = admin.client().put(path, Map.of("department", "新部门" + tag));
        assertThat(fresh.json().path("department").path("nameZh").asString()).isEqualTo("新部门" + tag);
        assertThat(fresh.json().path("department").path("nameEn").isNull()).isTrue();
        assertThat(admin.client().delete("/api/admin/departments/" + dept).status()).isEqualTo(204);
    }

    @Test
    void renamingReachesMembersAndColleagues() throws Exception {
        var admin = admin();
        var member = person("Dept Member");
        var colleague = person("Dept Watcher");
        var tag = tag();
        admin.client().put("/api/admin/employees/" + member.id() + "/profile", Map.of("department", "Legal " + tag));
        var dept = member.client().get("/api/me").json().path("department").path("id").asString();

        try (var mine = StompTestClient.connect(port, member.client());
             var theirs = StompTestClient.connect(port, colleague.client())) {
            admin.client().put("/api/admin/departments/" + dept, Map.of("nameZh", "法务部" + tag, "nameEn", "Legal " + tag));

            var me = mine.withinOneSecond("me.updated");
            assertThat(me).isNotNull();
            assertThat(me.path("data").path("department").path("nameZh").asString()).isEqualTo("法务部" + tag);
            var seen = theirs.withinOneSecond("user.updated");
            assertThat(seen).isNotNull();
            assertThat(seen.path("data").path("department").path("nameZh").asString()).isEqualTo("法务部" + tag);
        }
    }

    @Test
    void iconHeadAndMovingPeople() {
        var admin = admin();
        var a = person("Mover A");
        var b = person("Mover B");
        var tag = tag();
        var design = admin.client().post("/api/admin/departments", Map.of("nameEn", "Design " + tag, "icon", "🎨"));
        assertThat(design.status()).as(design.body()).isEqualTo(201);
        assertThat(design.json().path("icon").asString()).isEqualTo("🎨");
        assertThat(design.json().path("headId").isNull()).isTrue();
        var designId = design.json().path("id").asString();
        var ops = admin.client().post("/api/admin/departments", Map.of("nameEn", "Ops " + tag)).json().path("id").asString();

        // 两个人放进设计部；再交一次不重复算
        var moved = admin.client().post("/api/admin/departments/" + designId + "/members", Map.of("userIds", List.of(a.id(), b.id())));
        assertThat(moved.status()).as(moved.body()).isEqualTo(200);
        assertThat(moved.json().path("memberCount").asInt()).isEqualTo(2);
        assertThat(admin.client().post("/api/admin/departments/" + designId + "/members", Map.of("userIds", List.of(a.id())))
            .json().path("memberCount").asInt()).isEqualTo(2);
        assertThat(a.client().get("/api/me").json().path("department").path("id").asString()).isEqualTo(designId);

        // 负责人必须是部门里的人
        var outsider = person("Outsider");
        var bad = admin.client().put("/api/admin/departments/" + designId + "/head", Map.of("userId", outsider.id()));
        assertThat(bad.status()).isEqualTo(400);
        assertThat(bad.json().path("code").asString()).isEqualTo("head_not_member");
        var head = admin.client().put("/api/admin/departments/" + designId + "/head", Map.of("userId", a.id()));
        assertThat(head.status()).as(head.body()).isEqualTo(200);
        assertThat(head.json().path("headId").asString()).isEqualTo(a.id().toString());
        assertThat(head.json().path("headName").asString()).startsWith("Mover A");

        // 只换图标：名字不变，图标去掉
        var renamed = admin.client().put("/api/admin/departments/" + designId, Map.of("nameEn", "Design " + tag, "icon", ""));
        assertThat(renamed.json().path("icon").isNull()).isTrue();
        assertThat(renamed.json().path("headId").asString()).isEqualTo(a.id().toString());

        // 负责人移到别的部门：设计部没有负责人了，移回来也不会自动变回负责人
        admin.client().post("/api/admin/departments/" + ops + "/members", Map.of("userIds", List.of(a.id())));
        assertThat(find(admin.client().get("/api/admin/departments").json(), designId).path("headId").isNull()).isTrue();
        admin.client().post("/api/admin/departments/" + designId + "/members", Map.of("userIds", List.of(a.id())));
        var after = find(admin.client().get("/api/admin/departments").json(), designId);
        assertThat(after.path("headId").isNull()).isTrue();
        assertThat(after.path("memberCount").asInt()).isEqualTo(2);

        // 有一个不认识的人整批不动
        var unknown = admin.client().post("/api/admin/departments/" + ops + "/members",
            Map.of("userIds", List.of(b.id(), UUID.randomUUID())));
        assertThat(unknown.status()).isEqualTo(404);
        assertThat(unknown.json().path("code").asString()).isEqualTo("employee_not_found");
        assertThat(b.client().get("/api/me").json().path("department").path("id").asString()).isEqualTo(designId);
        assertThat(admin.client().post("/api/admin/departments/" + ops + "/members", Map.of("userIds", List.of())).status())
            .isEqualTo(400);
    }

    @Test
    void onlyAdminsOfThisCompany() {
        var admin = admin();
        var worker = person("Not Admin");
        var dept = admin.client().post("/api/admin/departments", Map.of("nameEn", "Secret " + tag())).json().path("id").asString();

        assertThat(worker.client().get("/api/admin/departments").status()).isEqualTo(404);
        assertThat(worker.client().post("/api/admin/departments", Map.of("nameEn", "X " + tag())).status()).isEqualTo(404);
        assertThat(admin.client().put("/api/admin/departments/not-a-uuid", Map.of("nameEn", "Y")).status()).isEqualTo(404);
        assertThat(admin.client().put("/api/admin/departments/" + UUID.randomUUID(), Map.of("nameEn", "Y")).status())
            .isEqualTo(404);
        assertThat(admin.client().delete("/api/admin/departments/" + dept).status()).isEqualTo(204);
    }

    // ---- 工具 ----

    private static String tag() {
        return UUID.randomUUID().toString().substring(0, 8);
    }

    private Person admin() {
        var email = uniqueEmail("admin");
        var id = accounts.employee(email, "Admin " + email);
        accounts.makeSuperadmin(id);
        return new Person(id, email, signedIn(email));
    }

    private Person person(String displayName) {
        var email = uniqueEmail("p");
        var id = accounts.employee(email, displayName + " " + email);
        return new Person(id, email, signedIn(email));
    }

    private static JsonNode find(JsonNode list, String id) {
        for (var e : list) {
            if (e.path("id").asString().equals(id)) {
                return e;
            }
        }
        throw new AssertionError("No department " + id + " in " + list);
    }
}
