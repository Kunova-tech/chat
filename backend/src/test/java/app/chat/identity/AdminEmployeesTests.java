package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/**
 * 管理后台的「员工」：列表、改名、发设置密码链接、停用和恢复（马上踢下线）、指定和取消管理员。
 * 自己改名字、补用户名的接口没有了。数据库是所有测试共用的，大家都在 kunzz：每个用例用不重复的邮箱，
 * 在列表里按 id 找人。
 */
@ExtendWith(OutputCaptureExtension.class)
class AdminEmployeesTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    /** 测试里建的账号：id 和邮箱（也是登录用的）。 */
    record Person(UUID id, String email) {
    }

    @Test
    void listShowsEmployees() {
        var admin = superadmin();
        var worker = person("Kunzz Worker");
        var gone = person("Kunzz Gone");
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", gone.id()).update();
        var applicant = uniqueEmail("pending");
        accounts.pending(applicant, "Pending Person");

        var list = admin.client().get("/api/admin/employees");

        assertThat(list.status()).as(list.body()).isEqualTo(200);
        assertThat(ids(list.json())).contains(admin.id().toString(), worker.id().toString(), gone.id().toString());
        var row = find(list.json(), worker.id());
        assertThat(row.path("displayName").asString()).isEqualTo("Kunzz Worker");
        assertThat(row.has("username")).isFalse();
        assertThat(row.path("email").asString()).isEqualTo(worker.email());
        assertThat(row.path("status").asString()).isEqualTo("active");
        assertThat(row.path("superadmin").asBoolean()).isFalse();
        assertThat(row.path("passwordSet").asBoolean()).isTrue();
        assertThat(row.path("lastSignInAt").isNull()).isTrue();
        assertThat(row.path("createdAt").asString()).isNotBlank();
        assertThat(find(list.json(), gone.id()).path("status").asString()).isEqualTo("disabled");
        var me = find(list.json(), admin.id());
        assertThat(me.path("superadmin").asBoolean()).isTrue();
        assertThat(me.path("lastSignInAt").asString()).isNotBlank();
        // 申请人不在员工列表里
        assertThat(list.body()).doesNotContain(applicant);
    }

    @Test
    void assignUsernameIsGone() {
        var admin = superadmin().client();
        var worker = person("No Username");

        var res = admin.put("/api/admin/employees/" + worker.id() + "/username", Map.of("username", "chen"));

        assertThat(res.status()).isEqualTo(404);
        var username = jdbc.sql("SELECT username IS NULL FROM users WHERE id = :id").param("id", worker.id())
            .query(Boolean.class).single();
        assertThat(username).isTrue();
    }

    @Test
    void pendingRejectedAndUnknownAreNotEmployees() {
        var admin = superadmin().client();
        var pending = accounts.pending(uniqueEmail("pending"), "Pending Person");

        assertNotFound(admin.post("/api/admin/employees/" + pending + "/disable", null));
        assertNotFound(admin.put("/api/admin/employees/" + pending + "/superadmin", Map.of("superadmin", true)));
        jdbc.sql("UPDATE users SET status = 'rejected' WHERE id = :id").param("id", pending).update();
        assertNotFound(admin.post("/api/admin/employees/" + pending + "/enable", null));
        assertThat(jdbc.sql("SELECT status FROM users WHERE id = :id").param("id", pending).query(String.class).single())
            .isEqualTo("rejected");
        // 不存在的和写错格式的 id 也一样
        assertNotFound(admin.post("/api/admin/employees/" + UUID.randomUUID() + "/disable", null));
        assertNotFound(admin.post("/api/admin/employees/not-a-uuid/disable", null));
    }

    @Test
    void disableKicksSessions() {
        var admin = superadmin();
        var worker = person("Worker");
        var session = signedIn(worker.email());

        var disabled = admin.client().post("/api/admin/employees/" + worker.id() + "/disable", null);

        assertThat(disabled.status()).as(disabled.body()).isEqualTo(204);
        assertThat(session.get("/api/me").status()).isEqualTo(401);
        var again = login(worker.email(), PASSWORD);
        assertThat(again.status()).isEqualTo(401);
        assertThat(again.code()).isEqualTo("invalid_credentials");
        assertThat(find(admin.client().get("/api/admin/employees").json(), worker.id()).path("status").asString())
            .isEqualTo("disabled");

        assertThat(admin.client().post("/api/admin/employees/" + worker.id() + "/enable", null).status()).isEqualTo(204);
        assertThat(signedIn(worker.email()).get("/api/me").status()).isEqualTo(200);
        assertThat(actions(worker.id())).containsExactly("disable:" + admin.id(), "enable:" + admin.id());

        // 不能停用自己
        var self = admin.client().post("/api/admin/employees/" + admin.id() + "/disable", null);
        assertThat(self.status()).isEqualTo(409);
        assertThat(self.code()).isEqualTo("cannot_target_self");
    }

    @Test
    void signOutEverywhereKicksSessionsButKeepsTheAccount() {
        var admin = superadmin();
        var worker = person("Sign Out Worker");
        var phone = signedIn(worker.email());
        var laptop = signedIn(worker.email());

        var out = admin.client().post("/api/admin/employees/" + worker.id() + "/sign-out", null);

        assertThat(out.status()).as(out.body()).isEqualTo(204);
        assertThat(phone.get("/api/me").status()).isEqualTo(401);
        assertThat(laptop.get("/api/me").status()).isEqualTo(401);
        // 账号还能用，密码不变
        assertThat(signedIn(worker.email()).get("/api/me").status()).isEqualTo(200);
        assertThat(find(admin.client().get("/api/admin/employees").json(), worker.id()).path("status").asString()).isEqualTo("active");
        assertThat(actions(worker.id())).containsExactly("sign_out_everywhere:" + admin.id());

        // 不能对自己用；不是管理员不能用
        var self = admin.client().post("/api/admin/employees/" + admin.id() + "/sign-out", null);
        assertThat(self.status()).isEqualTo(409);
        assertThat(self.code()).isEqualTo("cannot_target_self");
        assertThat(phone.post("/api/admin/employees/" + admin.id() + "/sign-out", null).status()).isEqualTo(401);
        assertNotFound(admin.client().post("/api/admin/employees/" + UUID.randomUUID() + "/sign-out", null));
    }

    @Test
    void activityListsWhatAdminsDidNewestFirst() {
        var admin = superadmin();
        var worker = person("Activity Worker");
        var base = "/api/admin/employees/" + worker.id();
        assertThat(admin.client().put(base + "/superadmin", Map.of("superadmin", true)).status()).isEqualTo(204);
        assertThat(admin.client().patch(base, Map.of("displayName", "Activity Renamed")).status()).isEqualTo(200);
        assertThat(admin.client().post(base + "/sign-out", null).status()).isEqualTo(204);

        var res = admin.client().get(base + "/activity");

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var actions = new java.util.ArrayList<String>();
        res.json().forEach(e -> actions.add(e.path("action").asString()));
        assertThat(actions).containsExactly("sign_out_everywhere", "rename", "grant_superadmin");
        var first = res.json().get(0);
        assertThat(first.path("actorId").asString()).isEqualTo(admin.id().toString());
        assertThat(first.path("actorName").asString()).startsWith("Admin ");
        assertThat(first.path("at").asString()).isNotBlank();

        // 不是管理员不行；不存在的、写错的 id 是 404
        var plain = person("Plain Worker");
        var self = signedIn(plain.email());
        assertThat(self.get("/api/admin/employees/" + admin.id() + "/activity").status()).isIn(403, 404);
        assertNotFound(admin.client().get("/api/admin/employees/" + UUID.randomUUID() + "/activity"));
        assertNotFound(admin.client().get("/api/admin/employees/not-a-uuid/activity"));
    }

        @Test
    void disablingKicksOpenSockets() throws Exception {
        var admin = superadmin().client();
        var worker = person("Socket Worker");
        var device = signedIn(worker.email());

        try (var socket = StompTestClient.connect(port, device)) {
            assertThat(socket.isConnected()).isTrue();

            assertThat(admin.post("/api/admin/employees/" + worker.id() + "/disable", null).status()).isEqualTo(204);

            assertThat(disconnectsWithinOneSecond(socket)).isTrue();
        }
    }

    @Test
    void disablingAnotherSuperadminIsAllowed() {
        var a = superadmin();
        var b = superadmin();

        assertThat(a.client().post("/api/admin/employees/" + b.id() + "/disable", null).status()).isEqualTo(204);

        assertThat(b.client().get("/api/me").status()).isEqualTo(401);
        assertThat(a.client().get("/api/admin/employees").status()).isEqualTo(200);
    }

    @Test
    void sendLinkStillWorksWhenMailFails(CapturedOutput output) {
        var admin = superadmin();
        var failing = person("Mail Fails");
        var crashing = person("Mail Crashes");
        mail.failFor(failing.email());
        mail.throwFor(crashing.email());

        var failed = admin.client().post("/api/admin/employees/" + failing.id() + "/send-password-link", null);
        var crashed = admin.client().post("/api/admin/employees/" + crashing.id() + "/send-password-link", null);

        assertThat(failed.status()).as(failed.body()).isEqualTo(200);
        assertThat(failed.json().path("mailSent").asBoolean()).isFalse();
        assertThat(crashed.status()).as(crashed.body()).isEqualTo(200);
        assertThat(crashed.json().path("mailSent").asBoolean()).isFalse();
        // 链接照样发了（记了操作），他的密码不动
        assertThat(actions(crashing.id())).containsExactly("send_password_link:" + admin.id());
        assertThat(login(crashing.email(), PASSWORD).status()).isEqualTo(200);
        assertThat(output.getAll()).contains("IllegalStateException").doesNotContain("simulated mailer crash");
    }

    @Test
    void sendLinkAllowsSelfButNotDisabled() {
        var admin = superadmin();
        var worker = person("Disabled Worker");

        // 给自己发也可以（和自己点忘记密码一样）
        var self = admin.client().post("/api/admin/employees/" + admin.id() + "/send-password-link", null);
        assertThat(self.status()).as(self.body()).isEqualTo(200);
        assertThat(self.json().path("mailSent").asBoolean()).isTrue();
        assertThat(admin.client().get("/api/me").status()).isEqualTo(200);

        assertThat(admin.client().post("/api/admin/employees/" + worker.id() + "/disable", null).status()).isEqualTo(204);
        var before = snapshot(worker.id());
        var disabled = admin.client().post("/api/admin/employees/" + worker.id() + "/send-password-link", null);
        assertThat(disabled.status()).isEqualTo(409);
        assertThat(disabled.code()).isEqualTo("employee_disabled");

        assertThat(snapshot(worker.id())).isEqualTo(before);
        assertThat(mail.to(worker.email())).isEmpty();
        assertThat(actions(worker.id())).containsExactly("disable:" + admin.id());
        assertThat(actions(admin.id())).containsExactly("send_password_link:" + admin.id());
    }

    /** 设过密码的人：发的是重设密码链接，他原来的密码照样能用，开着的设备也不退出。 */
    @Test
    void sendLinkToSomeoneWithPasswordKeepsTheirPassword() throws Exception {
        var admin = superadmin().client();
        var worker = person("Has Password");
        var device = signedIn(worker.email());

        try (var socket = StompTestClient.connect(port, device)) {
            var res = admin.post("/api/admin/employees/" + worker.id() + "/send-password-link", null);

            assertThat(res.status()).as(res.body()).isEqualTo(200);
            assertThat(res.json().path("mailSent").asBoolean()).isTrue();
            var text = mail.last(worker.email()).text();
            assertThat(text).contains("/reset-password?token=").doesNotContain("/set-password?token=");
            assertThat(device.get("/api/me").status()).isEqualTo(200);
            assertThat(login(worker.email(), PASSWORD).status()).isEqualTo(200);
            assertThat(disconnectsWithinOneSecond(socket)).isFalse();
        }
        var row = find(admin.get("/api/admin/employees").json(), worker.id());
        assertThat(row.path("passwordSet").asBoolean()).isTrue();
        // 链接本身能用：设了新密码，所有设备退出（和他自己点忘记密码一样）
        var reset = client().post("/api/auth/password/reset", Map.of("token", mail.lastToken(worker.email()),
            "password", "Brand-new-password"));
        assertThat(reset.status()).isEqualTo(204);
        assertThat(device.get("/api/me").status()).isEqualTo(401);
    }

    /** 还没设密码的人（批准后没点链接）：员工列表里 passwordSet 为假，发的是设密码链接。 */
    @Test
    void sendToSomeoneWithoutPasswordSendsATempPassword() {
        var admin = superadmin().client();
        var worker = person("No Password Yet");
        jdbc.sql("UPDATE users SET password_hash = NULL WHERE id = :id").param("id", worker.id()).update();

        assertThat(find(admin.get("/api/admin/employees").json(), worker.id()).path("passwordSet").asBoolean())
            .isFalse();
        var res = admin.post("/api/admin/employees/" + worker.id() + "/send-password-link", null);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var temp = mail.tempPassword(worker.email());
        var signedIn = login(worker.email(), temp);
        assertThat(signedIn.status()).as(signedIn.body()).isEqualTo(200);
        assertThat(signedIn.json().path("mustChangePassword").asBoolean()).isTrue();
    }

    /**
     * 超级管理员（platform_admin）也是公司里的员工，列表里标出来；公司管理员不能取消他的管理员、停用、删除他，
     * 不能改他的邮箱：409 cannot_target_platform_admin，什么都不改。改名照常可以。
     */
    @Test
    void platformAdminIsProtected() {
        var admin = superadmin();
        var boss = superadmin();
        accounts.makePlatformAdmin(boss.id());
        var path = "/api/admin/employees/" + boss.id();

        assertThat(find(admin.client().get("/api/admin/employees").json(), boss.id()).path("platformAdmin").asBoolean())
            .isTrue();
        assertThat(find(admin.client().get("/api/admin/employees").json(), admin.id()).path("platformAdmin")
            .asBoolean()).isFalse();

        for (var res : List.of(
            admin.client().put(path + "/superadmin", Map.of("superadmin", false)),
            admin.client().post(path + "/disable", null),
            admin.client().put(path + "/email", Map.of("email", uniqueEmail("taken-over"))),
            admin.client().delete(path))) {
            assertThat(res.status()).as(res.body()).isEqualTo(409);
            assertThat(res.code()).isEqualTo("cannot_target_platform_admin");
        }
        var me = boss.client().get("/api/me");
        assertThat(me.status()).isEqualTo(200);
        assertThat(me.json().path("role").asString()).isEqualTo("superadmin");
        assertThat(me.json().path("platformAdmin").asBoolean()).isTrue();
        assertThat(actions(boss.id())).isEmpty();

        var rename = admin.client().patch(path, Map.of("displayName", "Renamed Boss"));
        assertThat(rename.status()).as(rename.body()).isEqualTo(200);
    }

    @Test
    void renameReachesTeammates() throws Exception {
        var admin = superadmin();
        var renamed = person("Old Name");
        var colleague = person("Colleague");
        var renamedClient = signedIn(renamed.email());
        var colleagueClient = signedIn(colleague.email());
        createTeam("Studio", renamedClient, colleagueClient);

        try (var socket = StompTestClient.connect(port, colleagueClient)) {
            var res = admin.client().patch("/api/admin/employees/" + renamed.id(), Map.of("displayName", "  New Name  "));

            assertThat(res.status()).as(res.body()).isEqualTo(200);
            assertThat(res.json().path("displayName").asString()).isEqualTo("New Name");
            var event = socket.withinOneSecond("user.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("userId").asString()).isEqualTo(renamed.id().toString());
            assertThat(event.path("data").path("displayName").asString()).isEqualTo("New Name");
        }
        assertThat(renamedClient.get("/api/me").json().path("displayName").asString()).isEqualTo("New Name");
        assertThat(actions(renamed.id())).containsExactly("rename:" + admin.id());
    }

    @Test
    void renameChecksInput() {
        var admin = superadmin().client();
        var worker = person("Checked Name");
        var path = "/api/admin/employees/" + worker.id();

        var bad = new ArrayList<String>(List.of("   ", "a".repeat(81), "Line\nBreak", "Tab\tInside", "Bell\u0007Ring"));
        bad.add("Line" + (char) 0x2028 + "Separator");
        bad.add("Para" + (char) 0x2029 + "Separator");
        bad.add("Next" + (char) 0x85 + "Line");
        bad.add("Right" + (char) 0x202E + "ToLeft");
        bad.add("Isolate" + (char) 0x2066 + "Inside");
        for (var name : bad) {
            var res = admin.patch(path, Map.of("displayName", name));
            assertThat(res.status()).as("%s: %s", name, res.body()).isEqualTo(400);
            assertThat(res.code()).isEqualTo("validation_failed");
        }
        var missing = admin.patch(path, new HashMap<String, Object>());
        assertThat(missing.status()).isEqualTo(400);

        assertThat(admin.patch(path, Map.of("displayName", "  " + "a".repeat(80) + "  ")).status()).isEqualTo(200);
        assertThat(snapshot(worker.id()).get("display_name")).isEqualTo("a".repeat(80));
    }

    @Test
    void selfRenameIsGone() {
        var worker = person("Fixed Name");
        var device = signedIn(worker.email());

        var res = device.patch("/api/me", Map.of("displayName", "X", "theme", "light"));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("displayName").asString()).isEqualTo("Fixed Name");
        assertThat(res.json().path("theme").asString()).isEqualTo("light");
        assertThat(device.get("/api/me").json().path("displayName").asString()).isEqualTo("Fixed Name");
    }

    @Test
    void cannotRemoveLastOrSelf() {
        var a = superadmin();

        var self = a.client().put("/api/admin/employees/" + a.id() + "/superadmin", Map.of("superadmin", false));
        assertThat(self.status()).isEqualTo(409);
        assertThat(self.code()).isEqualTo("cannot_target_self");

        var b = superadmin();
        var revoked = b.client().get("/api/me");
        assertThat(revoked.json().path("role").asString()).isEqualTo("superadmin");
        assertThat(a.client().put("/api/admin/employees/" + b.id() + "/superadmin", Map.of("superadmin", false))
            .status()).isEqualTo(204);
        assertThat(b.client().get("/api/me").json().path("role").asString()).isEqualTo("employee");
        assertThat(b.client().get("/api/admin/employees").status()).isEqualTo(404);

        var c = person("Promoted");
        assertThat(a.client().put("/api/admin/employees/" + c.id() + "/superadmin", Map.of("superadmin", true))
            .status()).isEqualTo(204);
        assertThat(signedIn(c.email()).get("/api/me").json().path("role").asString()).isEqualTo("superadmin");
        assertThat(actions(b.id())).containsExactly("revoke_superadmin:" + a.id());
        assertThat(actions(c.id())).containsExactly("grant_superadmin:" + a.id());
        assertThat(a.client().put("/api/admin/employees/" + c.id() + "/superadmin", Map.of()).status())
            .isEqualTo(400);
    }

    @Test
    void deleteRemovesAccountButKeepsHistory() {
        var admin = superadmin();
        var worker = person("Leaving Worker");
        var workerClient = signedIn(worker.email());
        var mate = employee("Mate");
        var other = employee("Other");
        var teamId = createTeam("Deleting", null, workerClient, mate);
        var group = workerClient.post("/api/chats", Map.of("userIds", List.of(idOf(mate), idOf(other))));
        assertThat(group.status()).as(group.body()).isEqualTo(201);
        var groupId = UUID.fromString(group.json().path("id").asString());
        var dm = mate.post("/api/chats", Map.of("userIds", List.of(worker.id())));
        var dmId = UUID.fromString(dm.json().path("id").asString());
        assertThat(mate.post("/api/conversations/" + dmId + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "hi")).status()).isEqualTo(201);

        var deleted = admin.client().delete("/api/admin/employees/" + worker.id());

        assertThat(deleted.status()).as(deleted.body()).isEqualTo(204);
        assertThat(workerClient.get("/api/me").status()).isEqualTo(401);
        assertThat(login(worker.email(), PASSWORD).status()).isEqualTo(401);
        assertThat(ids(admin.client().get("/api/admin/employees").json())).doesNotContain(worker.id().toString());
        var row = jdbc.sql("SELECT status, email, display_name, password_hash IS NULL AS no_password FROM users WHERE id = :id")
            .param("id", worker.id()).query().singleRow();
        assertThat(row.get("status")).isEqualTo("deleted");
        assertThat(row.get("display_name")).isEqualTo("Deleted user");
        assertThat(row.get("no_password")).isEqualTo(true);
        // 原来的邮箱空出来了，可以再用
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email = :e").param("e", worker.email())
            .query(Integer.class).single()).isZero();
        // 移出团队和小群（群主转给别人），私聊和里面的消息留着
        assertThat(isMember("team_members", "team_id", UUID.fromString(teamId), worker.id())).isFalse();
        assertThat(isMember("conversation_members", "conversation_id", groupId, worker.id())).isFalse();
        assertThat(jdbc.sql("SELECT owner_id FROM conversations WHERE id = :id").param("id", groupId)
            .query(UUID.class).single()).isNotEqualTo(worker.id());
        assertThat(isMember("conversation_members", "conversation_id", dmId, worker.id())).isTrue();
        assertThat(jdbc.sql("SELECT count(*) FROM messages WHERE conversation_id = :id").param("id", dmId)
            .query(Integer.class).single()).isPositive();
        assertThat(actions(worker.id())).containsExactly("delete:" + admin.id());

        // 删过的再删：404；不能删自己
        assertNotFound(admin.client().delete("/api/admin/employees/" + worker.id()));
        var self = admin.client().delete("/api/admin/employees/" + admin.id());
        assertThat(self.status()).isEqualTo(409);
        assertThat(self.code()).isEqualTo("cannot_target_self");
    }

    // ---- 工具 ----

    private boolean isMember(String table, String column, UUID id, UUID userId) {
        return jdbc.sql("SELECT count(*) FROM " + table + " WHERE " + column + " = :id AND user_id = :user")
            .param("id", id).param("user", userId).query(Integer.class).single() > 0;
    }

    /** kunzz 的一个管理员：已登录的客户端和他的 id。 */
    record Admin(ApiClient client, UUID id) {
    }

    private Admin superadmin() {
        var email = uniqueEmail("admin");
        var id = accounts.employee(email, "Admin " + email);
        accounts.makeSuperadmin(id);
        return new Admin(signedIn(email), id);
    }

    private Person person(String displayName) {
        var email = uniqueEmail("u");
        var id = accounts.employee(email, displayName);
        return new Person(id, email);
    }

    private ApiClient.Response login(String email, String password) {
        return client().post("/api/auth/login", Map.of("email", email, "password", password));
    }

    private static boolean disconnectsWithinOneSecond(StompTestClient socket) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 1_000;
        while (System.currentTimeMillis() < deadline) {
            if (!socket.isConnected()) {
                return true;
            }
            Thread.sleep(20);
        }
        return !socket.isConnected();
    }

    private static void assertNotFound(ApiClient.Response res) {
        assertThat(res.status()).as(res.body()).isEqualTo(404);
        assertThat(res.code()).isEqualTo("employee_not_found");
    }

    /** 这个账号在数据库里的样子，用来确认没被改过。 */
    private Map<String, Object> snapshot(UUID id) {
        return jdbc.sql("""
                SELECT display_name, status, company_role, username, password_hash, must_change_password,
                       temp_password_expires_at
                  FROM users WHERE id = :id
                """)
            .param("id", id).query().singleRow();
    }

    private List<String> actions(UUID targetId) {
        return jdbc.sql("SELECT action || ':' || actor_id FROM admin_actions WHERE target_user_id = :id AND team_id IS NULL ORDER BY id")
            .param("id", targetId).query(String.class).list();
    }

    private static List<String> ids(JsonNode list) {
        var result = new ArrayList<String>();
        list.forEach(e -> result.add(e.path("id").asString()));
        return result;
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
