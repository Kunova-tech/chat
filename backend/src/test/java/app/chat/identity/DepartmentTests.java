package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * 管理后台「部门」页（ADR-0026）：部门有中文名、英文名（至少一个），管理员增、改、删；
 * 添加员工、改资料时交部门名，认中文名或英文名，没有就新建；改名推给部门里的人和同事；有人的部门不能删。
 * 一个人可以在几个部门（V92）：加进来不离开原来的，第一个是主部门；移到别的部门要说从哪个移。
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
    void iconAndMovingPeople() {
        var admin = admin();
        var a = person("Mover A");
        var b = person("Mover B");
        var tag = tag();
        var design = admin.client().post("/api/admin/departments", Map.of("nameEn", "Design " + tag, "icon", "🎨"));
        assertThat(design.status()).as(design.body()).isEqualTo(201);
        assertThat(design.json().path("icon").asString()).isEqualTo("🎨");
        var designId = design.json().path("id").asString();
        var ops = admin.client().post("/api/admin/departments", Map.of("nameEn", "Ops " + tag)).json().path("id").asString();

        // 两个人放进设计部；再交一次不重复算
        var moved = admin.client().post("/api/admin/departments/" + designId + "/members", Map.of("userIds", List.of(a.id(), b.id())));
        assertThat(moved.status()).as(moved.body()).isEqualTo(200);
        assertThat(moved.json().path("memberCount").asInt()).isEqualTo(2);
        assertThat(admin.client().post("/api/admin/departments/" + designId + "/members", Map.of("userIds", List.of(a.id())))
            .json().path("memberCount").asInt()).isEqualTo(2);
        assertThat(a.client().get("/api/me").json().path("department").path("id").asString()).isEqualTo(designId);

        // 只换图标：名字不变，图标去掉
        var renamed = admin.client().put("/api/admin/departments/" + designId, Map.of("nameEn", "Design " + tag, "icon", ""));
        assertThat(renamed.json().path("icon").isNull()).isTrue();

        // 移到别的部门再移回来：人数跟着变
        admin.client().post("/api/admin/departments/" + ops + "/members", Map.of("userIds", List.of(a.id()), "from", designId));
        assertThat(find(admin.client().get("/api/admin/departments").json(), designId).path("memberCount").asInt()).isEqualTo(1);
        assertThat(names(a.client().get("/api/me").json())).containsExactly("Ops " + tag);
        admin.client().post("/api/admin/departments/" + designId + "/members", Map.of("userIds", List.of(a.id()), "from", ops));
        assertThat(find(admin.client().get("/api/admin/departments").json(), designId).path("memberCount").asInt()).isEqualTo(2);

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
    void onePersonCanBeInSeveralDepartments() throws Exception {
        var admin = admin();
        var a = person("Several A");
        var colleague = person("Several Watcher");
        var tag = tag();
        var tech = create(admin, "Tech " + tag);
        var hr = create(admin, "HR " + tag);
        var art = create(admin, "Art " + tag);

        // 第一个是主部门；再加进两个，原来的还在，别的按名字排
        add(admin, tech, a);
        try (var mine = StompTestClient.connect(port, a.client());
             var theirs = StompTestClient.connect(port, colleague.client())) {
            add(admin, hr, a);
            assertThat(mine.withinOneSecond("me.updated").path("data").path("departments").size()).isEqualTo(2);
            assertThat(theirs.withinOneSecond("user.updated").path("data").path("departments").size()).isEqualTo(2);
        }
        add(admin, art, a);
        var me = a.client().get("/api/me").json();
        assertThat(me.path("department").path("id").asString()).isEqualTo(tech);
        assertThat(names(me)).containsExactly("Tech " + tag, "Art " + tag, "HR " + tag);
        for (var id : List.of(tech, hr, art)) {
            assertThat(count(admin, id)).isEqualTo(1);
        }
        // 同事看到的也一样：按 id 查、按名字找、管理后台的名单
        assertThat(names(colleague.client().get("/api/users?ids=" + a.id()).json().get(0))).hasSize(3);
        assertThat(names(colleague.client().get("/api/users?query=" + a.email()).json().get(0))).hasSize(3);
        assertThat(names(find(admin.client().get("/api/admin/employees").json(), a.id().toString()))).hasSize(3);

        // 有人的部门不能删，不管是不是他的主部门
        assertThat(admin.client().delete("/api/admin/departments/" + hr).code()).isEqualTo("department_in_use");

        // 移出主部门：剩下的第一个接上；不在里面的再移一次没关系
        assertThat(admin.client().delete("/api/admin/departments/" + tech + "/members/" + a.id()).status()).isEqualTo(204);
        assertThat(admin.client().delete("/api/admin/departments/" + tech + "/members/" + a.id()).status()).isEqualTo(204);
        assertThat(names(a.client().get("/api/me").json())).containsExactly("Art " + tag, "HR " + tag);

        // 从主部门移到已经在的另一个：只剩那一个
        assertThat(admin.client().post("/api/admin/departments/" + hr + "/members",
            Map.of("userIds", List.of(a.id()), "from", art)).status()).isEqualTo(200);
        assertThat(names(a.client().get("/api/me").json())).containsExactly("HR " + tag);

        assertThat(admin.client().delete("/api/admin/departments/" + hr + "/members/not-a-uuid").code()).isEqualTo("employee_not_found");
        assertThat(admin.client().delete("/api/admin/departments/" + UUID.randomUUID() + "/members/" + a.id()).code())
            .isEqualTo("department_not_found");
        assertThat(colleague.client().delete("/api/admin/departments/" + hr + "/members/" + a.id()).status()).isEqualTo(404);
    }

    @Test
    void adminPicksTheMainDepartment() {
        var admin = admin();
        var a = person("Picker");
        var tag = tag();
        var tech = create(admin, "Tech " + tag);
        var hr = create(admin, "HR " + tag);
        var profile = "/api/admin/employees/" + a.id() + "/profile";

        // 第一个是主部门，重复的只算一次
        var set = admin.client().put(profile, Map.of("departmentIds", List.of(tech, hr, tech), "phone", "123"));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(names(set.json())).containsExactly("Tech " + tag, "HR " + tag);
        var swapped = admin.client().put(profile, Map.of("departmentIds", List.of(hr, tech), "phone", "123"));
        assertThat(swapped.json().path("department").path("id").asString()).isEqualTo(hr);
        assertThat(names(swapped.json())).containsExactly("HR " + tag, "Tech " + tag);

        // 以前的页面只交一个部门名：换掉主部门，别的留着；空的是都不在
        var renamed = admin.client().put(profile, Map.of("department", "Lab " + tag, "phone", "123"));
        assertThat(names(renamed.json())).containsExactly("Lab " + tag, "Tech " + tag);
        assertThat(names(admin.client().put(profile, Map.of("department", "", "phone", "123")).json())).isEmpty();

        // 没有这个部门、别家公司的部门：404，原来的不动
        admin.client().put(profile, Map.of("departmentIds", List.of(tech)));
        var unknown = admin.client().put(profile, Map.of("departmentIds", List.of(hr, UUID.randomUUID())));
        assertThat(unknown.code()).isEqualTo("department_not_found");
        assertThat(names(a.client().get("/api/me").json())).containsExactly("Tech " + tag);
        assertThat(names(admin.client().put(profile, Map.of("departmentIds", List.of())).json())).isEmpty();
    }

    @Test
    void deletedEmployeeLeavesEveryDepartment() {
        var admin = admin();
        var a = person("Leaver");
        var tag = tag();
        var tech = create(admin, "Tech " + tag);
        var hr = create(admin, "HR " + tag);
        add(admin, tech, a);
        add(admin, hr, a);

        assertThat(admin.client().delete("/api/admin/employees/" + a.id()).status()).isIn(200, 204);
        assertThat(count(admin, hr)).isZero();
        assertThat(admin.client().delete("/api/admin/departments/" + hr).status()).isEqualTo(204);
        assertThat(admin.client().delete("/api/admin/departments/" + tech).status()).isEqualTo(204);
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

    private static String create(Person admin, String nameEn) {
        var res = admin.client().post("/api/admin/departments", Map.of("nameEn", nameEn));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static void add(Person admin, String departmentId, Person person) {
        var res = admin.client().post("/api/admin/departments/" + departmentId + "/members", Map.of("userIds", List.of(person.id())));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
    }

    private static int count(Person admin, String departmentId) {
        return find(admin.client().get("/api/admin/departments").json(), departmentId).path("memberCount").asInt();
    }

    private static List<String> names(JsonNode person) {
        var names = new ArrayList<String>();
        person.path("departments").forEach(d -> names.add(d.path("nameEn").asString()));
        return names;
    }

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
