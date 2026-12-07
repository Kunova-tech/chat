package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/**
 * 资料卡上的部门、职位、电话：员工自己改电话（PATCH /api/me），管理员改三项（PUT /api/admin/employees/{id}/profile），
 * 查人的接口带上它们，停用的人不给电话，改了推 user.updated。
 */
class ProfileFieldsTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    record Person(UUID id, String email, ApiClient client) {
    }

    @Test
    void employeeEditsOwnPhone() {
        var me = person("Phone Owner");

        var res = me.client().patch("/api/me", Map.of("phone", "  +60 12-345 (678)  "));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("phone").asString()).isEqualTo("+60 12-345 (678)");
        assertThat(me.client().get("/api/me").json().path("phone").asString()).isEqualTo("+60 12-345 (678)");

        // 不传电话不改
        assertThat(me.client().patch("/api/me", Map.of("theme", "dark")).json().path("phone").asString())
            .isEqualTo("+60 12-345 (678)");
        // 空字符串是清空
        assertThat(me.client().patch("/api/me", Map.of("phone", " ")).json().path("phone").isNull()).isTrue();
    }

    @Test
    void phoneMustLookLikeAPhone() {
        var me = person("Bad Phone");
        for (var bad : List.of("call me", "123#456", "1".repeat(33), "12\n34")) {
            var res = me.client().patch("/api/me", Map.of("phone", bad));
            assertThat(res.status()).as(bad).isEqualTo(400);
        }
        assertThat(me.client().get("/api/me").json().path("phone").isNull()).isTrue();
    }

    @Test
    void employeeCannotSetOwnDepartmentOrTitle() {
        var me = person("Self Promoter");

        var res = me.client().patch("/api/me", Map.of("department", "Board", "jobTitle", "CEO"));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("department").isNull()).isTrue();
        assertThat(res.json().path("jobTitle").isNull()).isTrue();
    }

    @Test
    void adminEditsProfile() {
        var admin = admin();
        var worker = person("Profile Worker");

        var res = admin.client().put("/api/admin/employees/" + worker.id() + "/profile",
            Map.of("department", "  Finance ", "jobTitle", "Accountant", "phone", "012-3456789"));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("department").asString()).isEqualTo("Finance");
        assertThat(res.json().path("jobTitle").asString()).isEqualTo("Accountant");
        assertThat(res.json().path("phone").asString()).isEqualTo("012-3456789");
        var row = find(admin.client().get("/api/admin/employees").json(), worker.id());
        assertThat(row.path("department").asString()).isEqualTo("Finance");
        var me = worker.client().get("/api/me").json();
        assertThat(me.path("department").asString()).isEqualTo("Finance");
        assertThat(me.path("jobTitle").asString()).isEqualTo("Accountant");
        assertThat(actions(worker.id())).containsExactly("edit_profile:" + admin.id());

        // 一样的再交一次不记操作；不填的项是清空
        admin.client().put("/api/admin/employees/" + worker.id() + "/profile",
            Map.of("department", "Finance", "jobTitle", "Accountant", "phone", "012-3456789"));
        assertThat(actions(worker.id())).hasSize(1);
        var cleared = admin.client().put("/api/admin/employees/" + worker.id() + "/profile", Map.of("department", "Finance"));
        assertThat(cleared.json().path("jobTitle").isNull()).isTrue();
        assertThat(cleared.json().path("phone").isNull()).isTrue();
    }

    @Test
    void adminProfileChecksInput() {
        var admin = admin();
        var worker = person("Checked Profile");
        var path = "/api/admin/employees/" + worker.id() + "/profile";

        assertThat(admin.client().put(path, Map.of("department", "d".repeat(65))).status()).isEqualTo(400);
        assertThat(admin.client().put(path, Map.of("jobTitle", "Line\nBreak")).status()).isEqualTo(400);
        assertThat(admin.client().put(path, Map.of("phone", "abc")).status()).isEqualTo(400);
        assertThat(admin.client().put(path, Map.of("department", "d".repeat(64))).status()).isEqualTo(200);
        assertThat(admin.client().put("/api/admin/employees/" + UUID.randomUUID() + "/profile", Map.of()).status())
            .isEqualTo(404);
    }

    @Test
    void onlyAdminsEditProfiles() {
        var worker = person("Not Admin");
        var other = person("Target");

        var res = worker.client().put("/api/admin/employees/" + other.id() + "/profile", Map.of("department", "X"));

        assertThat(res.status()).isEqualTo(404);
        assertThat(other.client().get("/api/me").json().path("department").isNull()).isTrue();
    }

    @Test
    void peopleLookupShowsFieldsButNotPhoneOfDeactivated() {
        var admin = admin();
        var a = person("Looker");
        var b = person("Looked At");
        admin.client().put("/api/admin/employees/" + b.id() + "/profile",
            Map.of("department", "Sales", "jobTitle", "Lead", "phone", "+60 1"));
        assertThat(a.client().post("/api/chats", Map.of("userIds", List.of(b.id().toString()))).status()).isIn(200, 201);

        var found = a.client().get("/api/users?ids=" + b.id()).json().get(0);
        assertThat(found.path("department").asString()).isEqualTo("Sales");
        assertThat(found.path("jobTitle").asString()).isEqualTo("Lead");
        assertThat(found.path("phone").asString()).isEqualTo("+60 1");
        var searched = a.client().get("/api/users?query=Looked").json().get(0);
        assertThat(searched.path("department").asString()).isEqualTo("Sales");

        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", b.id()).update();
        var gone = a.client().get("/api/users?ids=" + b.id()).json().get(0);
        assertThat(gone.path("active").asBoolean()).isFalse();
        assertThat(gone.path("department").asString()).isEqualTo("Sales");
        assertThat(gone.path("phone").isNull()).isTrue();
    }

    @Test
    void changesReachColleagues() throws Exception {
        var admin = admin();
        var changed = person("Changing Person");
        var colleague = person("Watching Colleague");

        try (var socket = StompTestClient.connect(port, colleague.client())) {
            admin.client().put("/api/admin/employees/" + changed.id() + "/profile",
                Map.of("department", "Ops", "jobTitle", "Manager"));
            var event = socket.withinOneSecond("user.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("userId").asString()).isEqualTo(changed.id().toString());
            assertThat(event.path("data").path("department").asString()).isEqualTo("Ops");
            assertThat(event.path("data").path("jobTitle").asString()).isEqualTo("Manager");

            changed.client().patch("/api/me", Map.of("phone", "999"));
            var phone = socket.withinOneSecond("user.updated");
            assertThat(phone).isNotNull();
            assertThat(phone.path("data").path("phone").asString()).isEqualTo("999");
        }
    }

    // ---- 工具 ----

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

    private List<String> actions(UUID targetId) {
        return jdbc.sql("SELECT action || ':' || actor_id FROM admin_actions WHERE target_user_id = :id AND team_id IS NULL ORDER BY id")
            .param("id", targetId).query(String.class).list();
    }

    private static JsonNode find(JsonNode list, UUID id) {
        for (var e : list) {
            if (e.path("id").asString().equals(id.toString())) {
                return e;
            }
        }
        throw new AssertionError("No employee " + id + " in " + list);
    }
}
