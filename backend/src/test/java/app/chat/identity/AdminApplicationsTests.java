package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.shared.security.Tokens;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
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
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/**
 * 管理后台的「申请」：管理员看等审核的申请、批准前改真名和邮箱、批准（不用填用户名，发设密码链接）、拒绝。
 * 数据库是所有测试共用的，所有申请都在 kunzz：每个用例用不重复的邮箱，在列表里按 id 或邮箱找自己的申请。
 */
@ExtendWith(OutputCaptureExtension.class)
class AdminApplicationsTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Autowired
    StringRedisTemplate redis;

    @Test
    void listShowsApplications() {
        var admin = superadmin();
        var email = uniqueEmail("hong");
        var id = applyAndFind(admin, "HONG MING SOON", email);

        var list = admin.get("/api/admin/applications");

        assertThat(list.status()).as(list.body()).isEqualTo(200);
        var item = find(list.json(), id);
        assertThat(item.path("displayName").asString()).isEqualTo("HONG MING SOON");
        assertThat(item.path("email").asString()).isEqualTo(email);
        assertThat(item.path("locale").asString()).isEqualTo("en");
        assertThat(item.path("appliedAt").asString()).isNotBlank();
        assertThat(item.has("suggestedUsername")).isFalse();
    }

    @Test
    void approveSendsSetPasswordLink() {
        var admin = superadmin();
        var email = uniqueEmail("hong");
        var id = applyAndFind(admin, "HONG MING SOON", email);

        var res = admin.post("/api/admin/applications/" + id + "/approve", null);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().has("username")).isFalse();
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        assertThat(res.json().path("userId").asString()).isEqualTo(id);
        var token = mail.setPasswordToken(email);
        assertThat(res.body()).doesNotContain(token);
        assertThat(mail.last(email).text()).doesNotContain("临时密码").doesNotContain("Temporary password");

        var row = jdbc.sql("SELECT status, password_hash, username FROM users WHERE id = :id")
            .param("id", UUID.fromString(id))
            .query((rs, n) -> {
                var map = new HashMap<String, Object>();
                map.put("status", rs.getString("status"));
                map.put("noPassword", rs.getString("password_hash") == null);
                map.put("noUsername", rs.getString("username") == null);
                return map;
            })
            .single();
        assertThat(row).containsEntry("status", "active").containsEntry("noPassword", true)
            .containsEntry("noUsername", true);
        var expires = jdbc.sql("""
                SELECT expires_at FROM user_tokens WHERE token_hash = :h AND purpose = 'set_password' AND used_at IS NULL
                """)
            .param("h", Tokens.sha256(token)).query(OffsetDateTime.class).single().toInstant();
        assertThat(expires).isBetween(Instant.now().plus(Duration.ofHours(71)), Instant.now().plus(Duration.ofHours(73)));

        var device = client();
        var set = device.post("/api/auth/password/set", Map.of("token", token, "password", "my-own-password-1"));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(client().post("/api/auth/login", Map.of("email", email, "password", "my-own-password-1"))
            .status()).isEqualTo(200);
        assertThat(ids(admin.get("/api/admin/applications").json())).doesNotContain(id);
    }

    @Test
    void approveIgnoresAnOldUsernameInTheBody() {
        var admin = superadmin();
        var email = uniqueEmail("old-client");
        var id = applyAndFind(admin, "Old Client", email);

        // 旧版前端还会带 username：不管它
        var res = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "H S"));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var noUsername = jdbc.sql("SELECT username IS NULL FROM users WHERE id = :id")
            .param("id", UUID.fromString(id)).query(Boolean.class).single();
        assertThat(noUsername).isTrue();
    }

    @Test
    void approveWritesEnglishMailForEnglishApplicants() {
        var admin = superadmin();
        var en = uniqueEmail("en");
        var zh = uniqueEmail("zh");
        var enId = applyAndFind(admin, "Ali", en);
        var zhId = applyAndFind(admin, "陈晨", zh, "zh-CN");

        admin.post("/api/admin/applications/" + enId + "/approve", null);
        admin.post("/api/admin/applications/" + zhId + "/approve", null);

        assertThat(mail.last(en).subject()).isEqualTo("Set your password to start using Chat");
        assertThat(mail.last(en).text()).startsWith("Hi Ali,").contains("sign in with this email: " + en);
        assertThat(mail.last(zh).subject()).isEqualTo("设置密码，开始用 Chat");
        assertThat(mail.last(zh).text()).startsWith("陈晨，你好：").contains("以后登录填这个邮箱：" + zh);
        assertThat(mail.setPasswordToken(en)).isNotBlank();
        assertThat(mail.setPasswordToken(zh)).isNotBlank();
    }

    @Test
    void approvingTwiceSendsOneMail() {
        var admin = superadmin();
        var email = uniqueEmail("twice");
        var id = applyAndFind(admin, "Twice", email);

        var first = admin.post("/api/admin/applications/" + id + "/approve", null);
        var second = admin.post("/api/admin/applications/" + id + "/approve", null);

        assertThat(first.status()).isEqualTo(200);
        assertThat(second.status()).isEqualTo(404);
        assertThat(second.code()).isEqualTo("application_not_found");
        assertThat(mail.to(email)).hasSize(1);
    }

    @Test
    void approvingConcurrentlySendsOneMail() throws Exception {
        var admin = superadmin();
        var email = uniqueEmail("race");
        var id = applyAndFind(admin, "Race", email);

        var statuses = new ArrayList<Integer>();
        var threads = new ArrayList<Thread>();
        for (int i = 0; i < 4; i++) {
            var thread = Thread.ofVirtual().start(() -> {
                var res = admin.post("/api/admin/applications/" + id + "/approve", null);
                synchronized (statuses) {
                    statuses.add(res.status());
                }
            });
            threads.add(thread);
        }
        for (var thread : threads) {
            thread.join();
        }

        assertThat(statuses).containsExactlyInAnyOrder(200, 404, 404, 404);
        assertThat(mail.to(email)).hasSize(1);
    }

    @Test
    void usernameCheckIsGone() {
        var admin = superadmin();

        assertThat(admin.get("/api/admin/usernames/check?username=hms").status()).isEqualTo(404);
    }

    @Test
    void editBeforeApprove() {
        var admin = superadmin();
        var wrong = uniqueEmail("wrong");
        var right = uniqueEmail("right");
        var id = applyAndFind(admin, "hong ming", wrong);

        var edited = admin.patch("/api/admin/applications/" + id,
            Map.of("displayName", "  Hong Ming Soon ", "email", " " + right.toUpperCase() + " "));

        assertThat(edited.status()).as(edited.body()).isEqualTo(200);
        assertThat(edited.json().path("displayName").asString()).isEqualTo("Hong Ming Soon");
        assertThat(edited.json().path("email").asString()).isEqualTo(right);
        assertThat(edited.json().has("suggestedUsername")).isFalse();
        // 只改一项，另一项不动
        var nameOnly = admin.patch("/api/admin/applications/" + id, Map.of("displayName", "HONG MING SOON"));
        assertThat(nameOnly.json().path("email").asString()).isEqualTo(right);

        var approve = admin.post("/api/admin/applications/" + id + "/approve", null);

        assertThat(approve.status()).isEqualTo(200);
        assertThat(mail.to(right)).hasSize(1);
        assertThat(mail.to(wrong)).isEmpty();
        assertThat(mail.last(right).text()).contains("HONG MING SOON");
    }

    @Test
    void editChecksInput() {
        var admin = superadmin();
        var employeeEmail = uniqueEmail("emp");
        accounts.employee(employeeEmail, "Employee");
        var otherEmail = uniqueEmail("other");
        apply("Other", otherEmail);
        var mine = uniqueEmail("mine");
        var id = applyAndFind(admin, "Mine", mine);

        var employee = admin.patch("/api/admin/applications/" + id, Map.of("email", employeeEmail));
        var applicant = admin.patch("/api/admin/applications/" + id, Map.of("email", otherEmail.toUpperCase()));
        var blank = admin.patch("/api/admin/applications/" + id, Map.of("displayName", "   "));
        var tooLong = admin.patch("/api/admin/applications/" + id, Map.of("displayName", "a".repeat(81)));
        var badEmail = admin.patch("/api/admin/applications/" + id, Map.of("email", "not-an-email"));

        assertThat(employee.status()).isEqualTo(409);
        assertThat(employee.code()).isEqualTo("email_taken");
        assertThat(applicant.status()).isEqualTo(409);
        assertThat(applicant.code()).isEqualTo("email_taken");
        assertThat(blank.status()).isEqualTo(400);
        assertThat(blank.code()).isEqualTo("validation_failed");
        assertThat(tooLong.status()).isEqualTo(400);
        assertThat(badEmail.status()).isEqualTo(400);
        for (var bad : new String[] {"Mine\nMore", "Mine More", "Mine\rMore"}) {
            var res = admin.patch("/api/admin/applications/" + id, Map.of("displayName", bad));
            assertThat(res.status()).as(res.body()).isEqualTo(400);
            assertThat(res.code()).isEqualTo("validation_failed");
        }
        // 改成自己现在的邮箱不算重
        assertThat(admin.patch("/api/admin/applications/" + id, Map.of("email", mine)).status()).isEqualTo(200);
    }

    @Test
    void rejectSendsNothing() {
        var admin = superadmin();
        var email = uniqueEmail("reject");
        var id = applyAndFind(admin, "Reject Me", email);

        var res = admin.post("/api/admin/applications/" + id + "/reject", null);

        assertThat(res.status()).as(res.body()).isEqualTo(204);
        assertThat(mail.to(email)).isEmpty();
        assertThat(status(id)).isEqualTo("rejected");
        assertThat(ids(admin.get("/api/admin/applications").json())).doesNotContain(id);
        var again = admin.post("/api/admin/applications/" + id + "/reject", null);
        assertThat(again.status()).isEqualTo(404);
        assertThat(again.code()).isEqualTo("application_not_found");
        var approve = admin.post("/api/admin/applications/" + id + "/approve", null);
        assertThat(approve.status()).isEqualTo(404);
    }

    @Test
    void unknownApplicationIs404() {
        var admin = superadmin();

        var unknown = admin.post("/api/admin/applications/" + UUID.randomUUID() + "/approve", null);
        var malformed = admin.post("/api/admin/applications/not-a-uuid/approve", null);

        assertThat(unknown.status()).isEqualTo(404);
        assertThat(unknown.code()).isEqualTo("application_not_found");
        assertThat(malformed.status()).isEqualTo(404);
        assertThat(malformed.code()).isEqualTo("application_not_found");
    }

    @Test
    void employeesCannotSeeAdmin() {
        var id = UUID.fromString(applyAndFind(superadmin(), "Pending", uniqueEmail("p")));
        var employee = employee("Plain Employee");

        var list = employee.get("/api/admin/applications");
        var approve = employee.post("/api/admin/applications/" + id + "/approve", null);

        assertThat(list.status()).isEqualTo(404);
        assertThat(list.code()).isEqualTo("not_found");
        assertThat(approve.status()).isEqualTo(404);
        assertThat(approve.code()).isEqualTo("not_found");
        // 请求体不合格也先是 404，不让人从 400 看出接口存在
        var badBody = employee.patch("/api/admin/applications/" + id, Map.of("displayName", "   "));
        assertThat(badBody.status()).isEqualTo(404);
        assertThat(badBody.code()).isEqualTo("not_found");
        assertThat(status(id.toString())).isEqualTo("pending");
        assertThat(client().get("/api/admin/applications").status()).isEqualTo(401);

        // 被停用的管理员也不行：他的会话直接作废（每个请求都查账号能不能用），当作没登录
        var bossEmail = uniqueEmail("boss");
        var bossId = accounts.employee(bossEmail, "Disabled Boss");
        accounts.makeSuperadmin(bossId);
        var boss = signedIn(bossEmail);
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", bossId).update();
        assertThat(boss.get("/api/admin/applications").status()).isEqualTo(401);
    }

    @Test
    void tokenNotLogged(CapturedOutput output) {
        var admin = superadmin();
        var email = uniqueEmail("log");
        var id = applyAndFind(admin, "Log Check", email);

        var res = admin.post("/api/admin/applications/" + id + "/approve", null);

        assertThat(res.status()).isEqualTo(200);
        var token = mail.setPasswordToken(email);
        assertThat(output.getAll()).doesNotContain(token);
    }

    @Test
    void mailFailureIsReported() {
        var admin = superadmin();
        var email = uniqueEmail("fail");
        var id = applyAndFind(admin, "Mail Fails", email);
        mail.failFor(email);

        var res = admin.post("/api/admin/applications/" + id + "/approve", null);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("mailSent").asBoolean()).isFalse();
        assertThat(status(id)).isEqualTo("active");
    }

    @Test
    void overLimitRecipientStillApprovesWithoutMail() {
        var admin = superadmin();
        var email = uniqueEmail("limited");
        var id = applyAndFind(admin, "Limited", email);
        // 这个收件人这一小时已经收了 5 封管理员触发的邮件
        redis.opsForValue().set("chat:limit:mail:email:" + Tokens.sha256(email), "5", Duration.ofHours(1));

        var res = admin.post("/api/admin/applications/" + id + "/approve", null);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("mailSent").asBoolean()).isFalse();
        assertThat(status(id)).isEqualTo("active");
        assertThat(mail.to(email)).isEmpty();
    }

    @Test
    void adminMailsAreNotLimitedByAdminIp() {
        var admin = superadmin();
        var ids = new ArrayList<String>();
        var emails = new ArrayList<String>();
        for (int i = 0; i < 3; i++) {
            var email = uniqueEmail("ip");
            emails.add(email);
            ids.add(applyAndFind(admin, "Ip " + i, email));
        }
        // 管理员这个 IP 的邮件桶已经满了（同一台机器上刚有人连点了很多次申请）
        redis.opsForValue().set("chat:limit:mail:ip:127.0.0.1", "1000", Duration.ofHours(1));
        redis.opsForValue().set("chat:limit:mail:ip:0:0:0:0:0:0:0:1", "1000", Duration.ofHours(1));

        for (int i = 0; i < ids.size(); i++) {
            var res = admin.post("/api/admin/applications/" + ids.get(i) + "/approve", null);
            assertThat(res.json().path("mailSent").asBoolean()).as(res.body()).isTrue();
            assertThat(mail.to(emails.get(i))).hasSize(1);
        }
    }

    @Test
    void approveRevokesOutstandingResetLinks() {
        var admin = superadmin();
        var email = uniqueEmail("reset");
        var id = applyAndFind(admin, "Reset Link", email);
        // 一条还没用的重设密码链接（比如很早以前的老账号留下的）
        var token = "stale-reset-token-" + UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO user_tokens (id, user_id, purpose, token_hash, expires_at)
                VALUES (:id, :user, 'reset_password', :hash, now() + interval '1 hour')
                """)
            .param("id", UUID.randomUUID()).param("user", UUID.fromString(id)).param("hash", Tokens.sha256(token))
            .update();

        assertThat(admin.post("/api/admin/applications/" + id + "/approve", null).status()).isEqualTo(200);

        var reset = client().post("/api/auth/password/reset", Map.of("token", token, "password", "brand-new-password-1"));
        assertThat(reset.status()).as(reset.body()).isEqualTo(410);
        assertThat(reset.code()).isEqualTo("token_invalid");
    }

    @Test
    void actionsAreRecorded() {
        var bossEmail = uniqueEmail("boss");
        var bossId = accounts.employee(bossEmail, "Boss");
        accounts.makeSuperadmin(bossId);
        var admin = signedIn(bossEmail);
        var approvedId = applyAndFind(admin, "Approved", uniqueEmail("approved"));
        var rejectedId = applyAndFind(admin, "Rejected", uniqueEmail("rejected"));

        admin.patch("/api/admin/applications/" + approvedId, Map.of("displayName", "Approved Person"));
        admin.post("/api/admin/applications/" + approvedId + "/approve", null);
        admin.post("/api/admin/applications/" + rejectedId + "/reject", null);

        assertThat(actions(approvedId)).containsExactly("edit_application:" + bossId, "approve:" + bossId);
        assertThat(actions(rejectedId)).containsExactly("reject:" + bossId);
        var companies = jdbc.sql("SELECT DISTINCT company_id FROM admin_actions WHERE target_user_id IN (:a, :r)")
            .param("a", UUID.fromString(approvedId)).param("r", UUID.fromString(rejectedId))
            .query(UUID.class).list();
        assertThat(companies).containsExactly(accounts.company("kunzz"));
    }

    // ---- 工具 ----

    /** kunzz 的一个管理员（随机邮箱），返回已登录的客户端。 */
    private ApiClient superadmin() {
        var email = uniqueEmail("admin");
        var id = accounts.employee(email, "Admin " + email);
        accounts.makeSuperadmin(id);
        return signedIn(email);
    }

    private void apply(String displayName, String email) {
        apply(displayName, email, "en");
    }

    private void apply(String displayName, String email, String locale) {
        var body = new HashMap<String, Object>();
        body.put("displayName", displayName);
        body.put("email", email);
        body.put("locale", locale);
        body.put("policyVersion", policyVersion);
        var res = client().post("/api/applications", body);
        assertThat(res.status()).as(res.body()).isEqualTo(202);
    }

    private String applyAndFind(ApiClient admin, String displayName, String email) {
        return applyAndFind(admin, displayName, email, "en");
    }

    /** 申请，再从管理后台的列表里按邮箱找到这条申请的 id。 */
    private String applyAndFind(ApiClient admin, String displayName, String email, String locale) {
        apply(displayName, email, locale);
        for (var item : admin.get("/api/admin/applications").json()) {
            if (item.path("email").asString().equals(email)) {
                return item.path("id").asString();
            }
        }
        throw new AssertionError("Application not listed: " + email);
    }

    private String status(String id) {
        return jdbc.sql("SELECT status FROM users WHERE id = :id")
            .param("id", UUID.fromString(id)).query(String.class).single();
    }

    private List<String> actions(String targetId) {
        return jdbc.sql("SELECT action || ':' || actor_id FROM admin_actions WHERE target_user_id = :t AND team_id IS NULL ORDER BY id")
            .param("t", UUID.fromString(targetId)).query(String.class).list();
    }

    private static JsonNode find(JsonNode list, String id) {
        for (var item : list) {
            if (item.path("id").asString().equals(id)) {
                return item;
            }
        }
        throw new AssertionError("No application " + id + " in " + list);
    }

    private static List<String> ids(JsonNode list) {
        var ids = new ArrayList<String>();
        list.forEach(item -> ids.add(item.path("id").asString()));
        return ids;
    }
}
