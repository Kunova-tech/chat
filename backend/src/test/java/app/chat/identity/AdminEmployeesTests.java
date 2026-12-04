package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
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
 * 管理后台的「员工」：列表、改名、重发临时密码、停用和恢复（马上踢下线）、给老账号补用户名、指定和取消超级管理员。
 * 自己改名字的接口没有了。数据库是所有测试共用的，每个用例用自己的新公司（acme-xxxxxxxx）。
 */
@ExtendWith(OutputCaptureExtension.class)
class AdminEmployeesTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    /** 测试里建的账号：id、登录名、邮箱。 */
    record Person(UUID id, String login, String email) {
    }

    @Test
    void listsOnlyOwnCompany() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var worker = person(code, "Acme Worker");
        var gone = person(code, "Acme Gone");
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", gone.id()).update();
        var kunzz = person("kunzz", "Kunzz Person");
        var applicant = uniqueEmail("pending");
        assertThat(client().post("/api/companies/" + code + "/applications", Map.of("displayName", "Pending Person",
            "email", applicant, "locale", "en", "policyVersion", policyVersion)).status()).isEqualTo(202);

        var list = admin.client().get("/api/admin/employees");

        assertThat(list.status()).as(list.body()).isEqualTo(200);
        assertThat(ids(list.json())).containsExactlyInAnyOrder(admin.id().toString(), worker.id().toString(),
            gone.id().toString());
        assertThat(ids(list.json())).doesNotContain(kunzz.id().toString());
        var row = find(list.json(), worker.id());
        assertThat(row.path("displayName").asString()).isEqualTo("Acme Worker");
        assertThat(row.path("username").asString()).isEqualTo(worker.login());
        assertThat(row.path("email").asString()).isEqualTo(worker.email());
        assertThat(row.path("status").asString()).isEqualTo("active");
        assertThat(row.path("superadmin").asBoolean()).isFalse();
        assertThat(row.path("mustChangePassword").asBoolean()).isFalse();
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
    void superadminCannotTouchAnotherCompany() {
        var code = newCompanyCode();
        var admin = superadmin(code).client();
        var victim = person("kunzz", "Kunzz Victim");
        var legacyEmail = uniqueEmail("legacy");
        var legacy = accounts.legacy(legacyEmail, "Kunzz Legacy");
        var before = snapshot(victim.id());
        var legacyBefore = snapshot(legacy);

        for (var id : List.of(victim.id(), legacy)) {
            var path = "/api/admin/employees/" + id;
            assertNotFound(admin.patch(path, Map.of("displayName", "Hacked")));
            assertNotFound(admin.post(path + "/resend-password", null));
            assertNotFound(admin.post(path + "/disable", null));
            assertNotFound(admin.post(path + "/enable", null));
            assertNotFound(admin.put(path + "/username", Map.of("username", "hacked")));
            assertNotFound(admin.put(path + "/superadmin", Map.of("superadmin", true)));
        }
        // 写错格式的 id 也一样
        assertNotFound(admin.post("/api/admin/employees/not-a-uuid/disable", null));

        assertThat(snapshot(victim.id())).isEqualTo(before);
        assertThat(snapshot(legacy)).isEqualTo(legacyBefore);
        assertThat(mail.to(victim.email())).isEmpty();
        assertThat(mail.to(legacyEmail)).isEmpty();
        assertThat(actions(victim.id())).isEmpty();
        assertThat(actions(legacy)).isEmpty();
        assertThat(signedIn(victim.login()).get("/api/me").status()).isEqualTo(200);
    }

    @Test
    void pendingAndRejectedAreNotEmployees() {
        var code = newCompanyCode();
        var admin = superadmin(code).client();
        var email = uniqueEmail("pending");
        client().post("/api/companies/" + code + "/applications", Map.of("displayName", "Pending Person",
            "email", email, "locale", "en", "policyVersion", policyVersion));
        var pending = jdbc.sql("SELECT id FROM users WHERE email = :e").param("e", email).query(UUID.class).single();

        assertNotFound(admin.post("/api/admin/employees/" + pending + "/disable", null));
        assertNotFound(admin.put("/api/admin/employees/" + pending + "/superadmin", Map.of("superadmin", true)));
        jdbc.sql("UPDATE users SET status = 'rejected' WHERE id = :id").param("id", pending).update();
        assertNotFound(admin.post("/api/admin/employees/" + pending + "/enable", null));
        assertThat(jdbc.sql("SELECT status FROM users WHERE id = :id").param("id", pending).query(String.class).single())
            .isEqualTo("rejected");
    }

    @Test
    void disableKicksSessions() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var worker = person(code, "Worker");
        var session = signedIn(worker.login());

        var disabled = admin.client().post("/api/admin/employees/" + worker.id() + "/disable", null);

        assertThat(disabled.status()).as(disabled.body()).isEqualTo(204);
        assertThat(session.get("/api/me").status()).isEqualTo(401);
        var again = login(worker.login(), PASSWORD);
        assertThat(again.status()).isEqualTo(401);
        assertThat(again.code()).isEqualTo("invalid_credentials");
        assertThat(find(admin.client().get("/api/admin/employees").json(), worker.id()).path("status").asString())
            .isEqualTo("disabled");

        assertThat(admin.client().post("/api/admin/employees/" + worker.id() + "/enable", null).status()).isEqualTo(204);
        assertThat(signedIn(worker.login()).get("/api/me").status()).isEqualTo(200);
        assertThat(actions(worker.id())).containsExactly("disable:" + admin.id(), "enable:" + admin.id());

        // 不能停用自己
        var self = admin.client().post("/api/admin/employees/" + admin.id() + "/disable", null);
        assertThat(self.status()).isEqualTo(409);
        assertThat(self.code()).isEqualTo("cannot_target_self");
    }

    @Test
    void disablingKicksOpenSockets() throws Exception {
        var code = newCompanyCode();
        var admin = superadmin(code).client();
        var worker = person(code, "Socket Worker");
        var device = signedIn(worker.login());

        try (var socket = StompTestClient.connect(port, device)) {
            assertThat(socket.isConnected()).isTrue();

            assertThat(admin.post("/api/admin/employees/" + worker.id() + "/disable", null).status()).isEqualTo(204);

            assertThat(disconnectsWithinOneSecond(socket)).isTrue();
        }
    }

    @Test
    void disablingAnotherSuperadminIsAllowed() {
        var code = newCompanyCode();
        var a = superadmin(code);
        var b = superadmin(code);

        assertThat(a.client().post("/api/admin/employees/" + b.id() + "/disable", null).status()).isEqualTo(204);

        assertThat(b.client().get("/api/me").status()).isEqualTo(401);
        assertThat(a.client().get("/api/admin/employees").status()).isEqualTo(200);
    }

    @Test
    void resendInvalidatesOldTempPassword() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var worker = person(code, "Resend Worker");

        var first = admin.client().post("/api/admin/employees/" + worker.id() + "/resend-password", null);
        assertThat(first.status()).as(first.body()).isEqualTo(200);
        assertThat(first.json().path("mailSent").asBoolean()).isTrue();
        var oldTemp = mail.tempPassword(worker.email());
        var second = admin.client().post("/api/admin/employees/" + worker.id() + "/resend-password", null);
        assertThat(second.json().path("mailSent").asBoolean()).isTrue();
        var newTemp = mail.tempPassword(worker.email());

        assertThat(newTemp).isNotEqualTo(oldTemp);
        assertThat(mail.username(worker.email())).isEqualTo(worker.login());
        assertThat(login(worker.login(), oldTemp).status()).isEqualTo(401);
        var device = client();
        assertThat(device.post("/api/auth/login", Map.of("username", worker.login(), "password", newTemp)).status())
            .isEqualTo(200);
        assertThat(device.get("/api/me").json().path("mustChangePassword").asBoolean()).isTrue();
        assertThat(actions(worker.id())).containsExactly("resend_password:" + admin.id(),
            "resend_password:" + admin.id());
        // 原来的密码也不能用了
        assertThat(login(worker.login(), PASSWORD).status()).isEqualTo(401);
    }

    @Test
    void resendKillsExistingSessionsAndSockets() throws Exception {
        var code = newCompanyCode();
        var admin = superadmin(code).client();
        var worker = person(code, "Signed In Worker");
        var device = signedIn(worker.login());

        try (var socket = StompTestClient.connect(port, device)) {
            var res = admin.post("/api/admin/employees/" + worker.id() + "/resend-password", null);
            assertThat(res.status()).as(res.body()).isEqualTo(200);

            assertThat(device.get("/api/me").status()).isEqualTo(401);
            assertThat(disconnectsWithinOneSecond(socket)).isTrue();
        }
    }

    @Test
    void credentialsMailShowsLocalTimeWithOffset() {
        var code = newCompanyCode();
        var admin = superadmin(code).client();
        var worker = person(code, "Mail Time");

        admin.post("/api/admin/employees/" + worker.id() + "/resend-password", null);

        var expires = jdbc.sql("SELECT temp_password_expires_at FROM users WHERE id = :id").param("id", worker.id())
            .query(OffsetDateTime.class).single();
        var local = expires.atZoneSameInstant(ZoneId.of("Asia/Kuala_Lumpur"))
            .format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"));
        assertThat(mail.last(worker.email()).text()).contains(local + " (UTC+8)").doesNotContain("UTC)");
    }

    @Test
    void resendNeedsAUsername() {
        var admin = superadmin("kunzz");
        var email = uniqueEmail("legacy");
        var legacy = accounts.legacy(email, "Legacy Person");

        var res = admin.client().post("/api/admin/employees/" + legacy + "/resend-password", null);

        assertThat(res.status()).isEqualTo(409);
        assertThat(res.code()).isEqualTo("username_required");
        assertThat(mail.to(email)).isEmpty();
        assertThat(login(email, PASSWORD).status()).isEqualTo(200);
    }

    @Test
    void resendStillWorksWhenMailFails(CapturedOutput output) {
        var code = newCompanyCode();
        var admin = superadmin(code).client();
        var failing = person(code, "Mail Fails");
        var crashing = person(code, "Mail Crashes");
        mail.failFor(failing.email());
        mail.throwFor(crashing.email());

        var failed = admin.post("/api/admin/employees/" + failing.id() + "/resend-password", null);
        var crashed = admin.post("/api/admin/employees/" + crashing.id() + "/resend-password", null);

        assertThat(failed.status()).isEqualTo(200);
        assertThat(failed.json().path("mailSent").asBoolean()).isFalse();
        assertThat(crashed.status()).as(crashed.body()).isEqualTo(200);
        assertThat(crashed.json().path("mailSent").asBoolean()).isFalse();
        // 临时密码照样换了：原来的密码不能再用
        assertThat(login(crashing.login(), PASSWORD).status()).isEqualTo(401);
        assertThat(output.getAll()).contains("IllegalStateException").doesNotContain("simulated mailer crash");
    }

    @Test
    void resendRefusesSelfAndDisabled() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var worker = person(code, "Disabled Worker");

        var self = admin.client().post("/api/admin/employees/" + admin.id() + "/resend-password", null);
        assertThat(self.status()).isEqualTo(409);
        assertThat(self.code()).isEqualTo("cannot_target_self");

        assertThat(admin.client().post("/api/admin/employees/" + worker.id() + "/disable", null).status()).isEqualTo(204);
        var before = snapshot(worker.id());
        var disabled = admin.client().post("/api/admin/employees/" + worker.id() + "/resend-password", null);
        assertThat(disabled.status()).isEqualTo(409);
        assertThat(disabled.code()).isEqualTo("employee_disabled");

        assertThat(snapshot(worker.id())).isEqualTo(before);
        assertThat(mail.to(worker.email())).isEmpty();
        assertThat(actions(worker.id())).containsExactly("disable:" + admin.id());
        assertThat(actions(admin.id())).isEmpty();
    }

    @Test
    void platformAdminIsOffLimits() {
        var code = newCompanyCode();
        var admin = superadmin(code).client();
        var platform = person(code, "Platform Admin");
        accounts.makeSuperadmin(platform.id());
        accounts.makePlatformAdmin(platform.id());
        var plain = person(code, "Platform Admin Two");
        accounts.makePlatformAdmin(plain.id());
        var before = snapshot(platform.id());
        var plainBefore = snapshot(plain.id());
        var path = "/api/admin/employees/" + platform.id();

        for (var res : List.of(admin.post(path + "/disable", null), admin.post(path + "/resend-password", null),
            admin.put(path + "/superadmin", Map.of("superadmin", false)),
            admin.put(path + "/superadmin", Map.of("superadmin", true)),
            admin.put("/api/admin/employees/" + plain.id() + "/superadmin", Map.of("superadmin", true)))) {
            assertThat(res.status()).as(res.body()).isEqualTo(409);
            assertThat(res.code()).isEqualTo("cannot_target_platform_admin");
        }

        assertThat(snapshot(platform.id())).isEqualTo(before);
        assertThat(snapshot(plain.id())).isEqualTo(plainBefore);
        assertThat(actions(platform.id())).isEmpty();
        assertThat(actions(plain.id())).isEmpty();
        assertThat(mail.to(platform.email())).isEmpty();
        assertThat(signedIn(platform.login()).get("/api/me").json().path("role").asString()).isEqualTo("superadmin");
    }

    @Test
    void renameReachesTeammates() throws Exception {
        var code = newCompanyCode();
        var admin = superadmin(code).client();
        var renamed = person(code, "Old Name");
        var colleague = person(code, "Colleague");
        var renamedClient = signedIn(renamed.login());
        var colleagueClient = signedIn(colleague.login());
        var teamId = renamedClient.post("/api/teams", Map.of("name", "Studio")).json().path("id").asString();
        var url = renamedClient.post("/api/teams/" + teamId + "/invites",
            Map.of("role", "member", "expiresInHours", 24)).json().path("url").asString();
        assertThat(colleagueClient.post("/api/invites/" + url.substring(url.lastIndexOf('/') + 1) + "/accept", null)
            .status()).isLessThan(300);

        try (var socket = StompTestClient.connect(port, colleagueClient)) {
            var res = admin.patch("/api/admin/employees/" + renamed.id(), Map.of("displayName", "  New Name  "));

            assertThat(res.status()).as(res.body()).isEqualTo(200);
            assertThat(res.json().path("displayName").asString()).isEqualTo("New Name");
            var event = socket.withinOneSecond("user.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("userId").asString()).isEqualTo(renamed.id().toString());
            assertThat(event.path("data").path("displayName").asString()).isEqualTo("New Name");
        }
        assertThat(renamedClient.get("/api/me").json().path("displayName").asString()).isEqualTo("New Name");
        assertThat(actions(renamed.id())).containsExactly("rename:" + superadminId(code));
    }

    @Test
    void renameChecksInput() {
        var code = newCompanyCode();
        var admin = superadmin(code).client();
        var worker = person(code, "Checked Name");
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
        var code = newCompanyCode();
        var worker = person(code, "Fixed Name");
        var device = signedIn(worker.login());

        var res = device.patch("/api/me", Map.of("displayName", "X", "theme", "light"));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("displayName").asString()).isEqualTo("Fixed Name");
        assertThat(res.json().path("theme").asString()).isEqualTo("light");
        assertThat(device.get("/api/me").json().path("displayName").asString()).isEqualTo("Fixed Name");
    }

    @Test
    void legacyEmailLoginStopsAfterUsername() {
        var admin = superadmin("kunzz");
        var email = uniqueEmail("chen");
        var legacy = signedUp(email, "Chen Legacy");
        var legacyId = UUID.fromString(legacy.get("/api/me").json().path("id").asString());

        var res = admin.client().put("/api/admin/employees/" + legacyId + "/username", Map.of("username", " Chen "));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("username").asString()).isEqualTo("chen@kunzz");
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        assertThat(mail.username(email)).isEqualTo("chen@kunzz");
        assertThat(mail.last(email).text()).doesNotContain(PASSWORD);
        var badLogin = login(email, PASSWORD);
        assertThat(badLogin.status()).isEqualTo(401);
        assertThat(badLogin.code()).isEqualTo("invalid_credentials");
        assertThat(login("chen@kunzz", PASSWORD).status()).isEqualTo(200);
        assertThat(actions(legacyId)).containsExactly("assign_username:" + admin.id());

        // 已经有用户名的不能再改
        var again = admin.client().put("/api/admin/employees/" + legacyId + "/username", Map.of("username", "chen2"));
        assertThat(again.status()).isEqualTo(409);
        assertThat(again.code()).isEqualTo("username_already_set");
        // 别人已经用了的用户名
        var otherEmail = uniqueEmail("chen-other");
        var other = accounts.legacy(otherEmail, "Other Chen");
        var taken = admin.client().put("/api/admin/employees/" + other + "/username", Map.of("username", "chen"));
        assertThat(taken.status()).isEqualTo(409);
        assertThat(taken.code()).isEqualTo("username_taken");
        var invalid = admin.client().put("/api/admin/employees/" + other + "/username", Map.of("username", "c"));
        assertThat(invalid.status()).isEqualTo(400);
        assertThat(login(otherEmail, PASSWORD).status()).isEqualTo(200);
    }

    @Test
    void cannotRemoveLastOrSelf() {
        var code = newCompanyCode();
        var a = superadmin(code);

        var self = a.client().put("/api/admin/employees/" + a.id() + "/superadmin", Map.of("superadmin", false));
        assertThat(self.status()).isEqualTo(409);
        assertThat(self.code()).isEqualTo("cannot_target_self");

        var b = superadmin(code);
        var revoked = b.client().get("/api/me");
        assertThat(revoked.json().path("role").asString()).isEqualTo("superadmin");
        assertThat(a.client().put("/api/admin/employees/" + b.id() + "/superadmin", Map.of("superadmin", false))
            .status()).isEqualTo(204);
        assertThat(b.client().get("/api/me").json().path("role").asString()).isEqualTo("employee");
        assertThat(b.client().get("/api/admin/employees").status()).isEqualTo(404);

        var c = person(code, "Promoted");
        assertThat(a.client().put("/api/admin/employees/" + c.id() + "/superadmin", Map.of("superadmin", true))
            .status()).isEqualTo(204);
        assertThat(signedIn(c.login()).get("/api/me").json().path("role").asString()).isEqualTo("superadmin");
        assertThat(actions(b.id())).containsExactly("revoke_superadmin:" + a.id());
        assertThat(actions(c.id())).containsExactly("grant_superadmin:" + a.id());
        assertThat(a.client().put("/api/admin/employees/" + c.id() + "/superadmin", Map.of()).status())
            .isEqualTo(400);
    }

    // ---- 工具 ----

    /** 公司里的一个超级管理员：已登录的客户端和他的 id。 */
    record Admin(ApiClient client, UUID id) {
    }

    private Admin superadmin(String code) {
        var username = "a" + UUID.randomUUID().toString().substring(0, 8);
        var id = accounts.employee(code, username, uniqueEmail(username), "Admin " + username);
        accounts.makeSuperadmin(id);
        return new Admin(signedIn(username + "@" + code), id);
    }

    /** 公司里唯一的那个超级管理员的 id（只用在只建了一个超级管理员的公司）。 */
    private UUID superadminId(String code) {
        return jdbc.sql("""
                SELECT u.id FROM users u JOIN companies c ON c.id = u.company_id
                WHERE c.code = :code AND u.company_role = 'superadmin'
                """)
            .param("code", code).query(UUID.class).single();
    }

    private Person person(String code, String displayName) {
        var username = "u" + UUID.randomUUID().toString().substring(0, 8);
        var email = uniqueEmail(username);
        var id = accounts.employee(code, username, email, displayName);
        return new Person(id, username + "@" + code, email);
    }

    private ApiClient.Response login(String login, String password) {
        return client().post("/api/auth/login", Map.of("username", login, "password", password));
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
        return jdbc.sql("SELECT action || ':' || actor_id FROM admin_actions WHERE target_user_id = :id ORDER BY id")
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

    private static String newCompanyCode() {
        return "acme-" + UUID.randomUUID().toString().substring(0, 8);
    }
}
