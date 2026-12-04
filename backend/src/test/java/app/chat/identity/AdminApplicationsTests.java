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
 * 管理后台的「申请」：超级管理员看等审核的申请和建议的用户名、批准前改真名和邮箱、检查用户名、批准（发临时密码邮件）、拒绝。
 * 数据库是所有测试共用的，每个用例用自己的新公司（acme-xxxxxxxx）。
 */
@ExtendWith(OutputCaptureExtension.class)
class AdminApplicationsTests extends IntegrationTest {

    private static final String TEMP_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

    @Autowired
    JdbcClient jdbc;

    @Autowired
    StringRedisTemplate redis;

    @Test
    void listShowsSuggestion() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        apply(code, "HONG MING SOON", uniqueEmail("hong"));
        apply(code, "陈晨", uniqueEmail("chen"));

        var list = admin.get("/api/admin/applications");

        assertThat(list.status()).as(list.body()).isEqualTo(200);
        assertThat(names(list.json())).containsExactly("HONG MING SOON", "陈晨");
        var first = list.json().get(0);
        assertThat(first.path("suggestedUsername").asString()).isEqualTo("hms");
        assertThat(first.path("locale").asString()).isEqualTo("en");
        assertThat(first.path("appliedAt").asString()).isNotBlank();
        assertThat(first.path("id").asString()).isNotBlank();
        assertThat(list.json().get(1).path("suggestedUsername").isNull()).isTrue();

        accounts.employee(code, "hms", uniqueEmail("hms"), "Someone Else");

        var again = admin.get("/api/admin/applications").json();
        assertThat(again.get(0).path("suggestedUsername").asString()).isEqualTo("hms2");
    }

    @Test
    void approveSendsCredentials() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var email = uniqueEmail("hong");
        var id = applyAndFind(admin, code, "HONG MING SOON", email);

        var res = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "hms"));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("username").asString()).isEqualTo("hms@" + code);
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        assertThat(res.json().path("userId").asString()).isEqualTo(id);
        assertThat(mail.username(email)).isEqualTo("hms@" + code);
        var temp = mail.tempPassword(email);
        assertThat(temp).hasSize(12);
        assertThat(temp.chars()).allMatch(c -> TEMP_CHARS.indexOf(c) >= 0);
        assertThat(res.body()).doesNotContain(temp);
        assertThat(mail.last(email).text()).contains("/login");

        var row = jdbc.sql("""
                SELECT status, must_change_password, temp_password_expires_at, password_hash FROM users WHERE id = :id
                """)
            .param("id", UUID.fromString(id))
            .query((rs, n) -> Map.of(
                "status", rs.getString("status"),
                "mustChange", rs.getBoolean("must_change_password"),
                "expires", rs.getObject("temp_password_expires_at", OffsetDateTime.class).toInstant(),
                "hash", rs.getString("password_hash")))
            .single();
        assertThat(row).containsEntry("status", "active").containsEntry("mustChange", true);
        assertThat((Instant) row.get("expires"))
            .isBetween(Instant.now().plus(Duration.ofHours(71)), Instant.now().plus(Duration.ofHours(73)));
        assertThat((String) row.get("hash")).isNotEqualTo(temp).startsWith("$argon2id$");

        var login = client().post("/api/auth/login", Map.of("username", "hms@" + code, "password", temp));
        assertThat(login.status()).as(login.body()).isEqualTo(200);
        assertThat(login.json().path("mustChangePassword").asBoolean()).isTrue();
        assertThat(admin.get("/api/admin/applications").json()).isEmpty();
    }

    @Test
    void approveWritesEnglishMailForEnglishApplicants() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var en = uniqueEmail("en");
        var zh = uniqueEmail("zh");
        var enId = applyAndFind(admin, code, "Ali", en);
        var zhId = applyAndFind(admin, code, "陈晨", zh, "zh-CN");

        admin.post("/api/admin/applications/" + enId + "/approve", Map.of("username", "ali"));
        admin.post("/api/admin/applications/" + zhId + "/approve", Map.of("username", "chenchen"));

        assertThat(mail.last(en).text()).contains("Username:").contains("Temporary password:");
        assertThat(mail.last(zh).text()).contains("用户名：").contains("临时密码：");
        assertThat(mail.username(zh)).isEqualTo("chenchen@" + code);
    }

    @Test
    void approvingTwiceSendsOneMail() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var email = uniqueEmail("twice");
        var id = applyAndFind(admin, code, "Twice", email);

        var first = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "twice"));
        var second = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "twice2"));

        assertThat(first.status()).isEqualTo(200);
        assertThat(second.status()).isEqualTo(404);
        assertThat(second.code()).isEqualTo("application_not_found");
        assertThat(mail.to(email)).hasSize(1);
        var username = jdbc.sql("SELECT username FROM users WHERE id = :id")
            .param("id", UUID.fromString(id)).query(String.class).single();
        assertThat(username).isEqualTo("twice");
    }

    @Test
    void approvingConcurrentlySendsOneMail() throws Exception {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var email = uniqueEmail("race");
        var id = applyAndFind(admin, code, "Race", email);

        var statuses = new ArrayList<Integer>();
        var threads = new ArrayList<Thread>();
        for (int i = 0; i < 4; i++) {
            var thread = Thread.ofVirtual().start(() -> {
                var res = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "race"));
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
    void approveWithTakenUsernameIs409() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        accounts.employee(code, "hms", uniqueEmail("hms"), "Taken");
        var email = uniqueEmail("hong");
        var id = applyAndFind(admin, code, "HONG MING SOON", email);

        var taken = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "hms"));
        var invalid = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "H S"));
        var missing = admin.post("/api/admin/applications/" + id + "/approve", Map.of());

        assertThat(taken.status()).as(taken.body()).isEqualTo(409);
        assertThat(taken.code()).isEqualTo("username_taken");
        assertThat(invalid.status()).isEqualTo(400);
        assertThat(invalid.code()).isEqualTo("validation_failed");
        assertThat(missing.status()).isEqualTo(400);
        assertThat(mail.to(email)).isEmpty();
        assertThat(status(id)).isEqualTo("pending");
        // 大写和前后空格当成同一个用户名
        var ok = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", " HMS2 "));
        assertThat(ok.status()).as(ok.body()).isEqualTo(200);
        assertThat(ok.json().path("username").asString()).isEqualTo("hms2@" + code);
    }

    @Test
    void usernameCheck() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        accounts.employee(code, "hms", uniqueEmail("hms"), "Taken");
        // 别家公司的同名不算占用
        accounts.employee(newCompanyCode(), "free", uniqueEmail("free"), "Other");

        var taken = admin.get("/api/admin/usernames/check?username=hms").json();
        var free = admin.get("/api/admin/usernames/check?username=free").json();
        var invalid = admin.get("/api/admin/usernames/check?username=h").json();
        var empty = admin.get("/api/admin/usernames/check?username=").json();

        assertThat(taken.path("valid").asBoolean()).isTrue();
        assertThat(taken.path("available").asBoolean()).isFalse();
        assertThat(free.path("valid").asBoolean()).isTrue();
        assertThat(free.path("available").asBoolean()).isTrue();
        assertThat(invalid.path("valid").asBoolean()).isFalse();
        assertThat(invalid.path("available").asBoolean()).isFalse();
        assertThat(empty.path("valid").asBoolean()).isFalse();
    }

    @Test
    void editBeforeApprove() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var wrong = uniqueEmail("wrong");
        var right = uniqueEmail("right");
        var id = applyAndFind(admin, code, "hong ming", wrong);

        var edited = admin.patch("/api/admin/applications/" + id,
            Map.of("displayName", "  Hong Ming Soon ", "email", " " + right.toUpperCase() + " "));

        assertThat(edited.status()).as(edited.body()).isEqualTo(200);
        assertThat(edited.json().path("displayName").asString()).isEqualTo("Hong Ming Soon");
        assertThat(edited.json().path("email").asString()).isEqualTo(right);
        assertThat(edited.json().path("suggestedUsername").asString()).isEqualTo("hms");
        // 只改一项，另一项不动
        var nameOnly = admin.patch("/api/admin/applications/" + id, Map.of("displayName", "HONG MING SOON"));
        assertThat(nameOnly.json().path("email").asString()).isEqualTo(right);

        var approve = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "hms"));

        assertThat(approve.status()).isEqualTo(200);
        assertThat(mail.to(right)).hasSize(1);
        assertThat(mail.to(wrong)).isEmpty();
        assertThat(mail.last(right).text()).contains("HONG MING SOON");
    }

    @Test
    void editChecksInput() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var employeeEmail = uniqueEmail("emp");
        accounts.employee(code, "emp", employeeEmail, "Employee");
        var otherEmail = uniqueEmail("other");
        apply(code, "Other", otherEmail);
        var id = applyAndFind(admin, code, "Mine", uniqueEmail("mine"));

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
        for (var bad : new String[] {"Mine\nMore", "Mine\u2028More", "Mine\rMore"}) {
            var res = admin.patch("/api/admin/applications/" + id, Map.of("displayName", bad));
            assertThat(res.status()).as(res.body()).isEqualTo(400);
            assertThat(res.code()).isEqualTo("validation_failed");
        }
        // 改成自己现在的邮箱不算重
        var mine = admin.get("/api/admin/applications").json().get(1).path("email").asString();
        assertThat(admin.patch("/api/admin/applications/" + id, Map.of("email", mine)).status()).isEqualTo(200);
    }

    @Test
    void rejectSendsNothing() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var email = uniqueEmail("reject");
        var id = applyAndFind(admin, code, "Reject Me", email);

        var res = admin.post("/api/admin/applications/" + id + "/reject", null);

        assertThat(res.status()).as(res.body()).isEqualTo(204);
        assertThat(mail.to(email)).isEmpty();
        assertThat(status(id)).isEqualTo("rejected");
        assertThat(admin.get("/api/admin/applications").json()).isEmpty();
        var again = admin.post("/api/admin/applications/" + id + "/reject", null);
        assertThat(again.status()).isEqualTo(404);
        assertThat(again.code()).isEqualTo("application_not_found");
        var approve = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "rejected"));
        assertThat(approve.status()).isEqualTo(404);
    }

    @Test
    void employeesCannotSeeAdmin() {
        var code = newCompanyCode();
        superadmin(code);
        var id = UUID.fromString(applyAndFind(superadmin(code), code, "Pending", uniqueEmail("p")));
        var employee = employee(code, "Plain Employee");

        var list = employee.get("/api/admin/applications");
        var check = employee.get("/api/admin/usernames/check?username=abc");
        var approve = employee.post("/api/admin/applications/" + id + "/approve", Map.of("username", "pending"));

        assertThat(list.status()).isEqualTo(404);
        assertThat(list.code()).isEqualTo("not_found");
        assertThat(check.status()).isEqualTo(404);
        assertThat(approve.status()).isEqualTo(404);
        assertThat(approve.code()).isEqualTo("not_found");
        // 请求体不合格也先是 404，不让人从 400 看出接口存在
        var badBody = employee.post("/api/admin/applications/" + id + "/approve", Map.of("username", "H S"));
        assertThat(badBody.status()).isEqualTo(404);
        assertThat(badBody.code()).isEqualTo("not_found");
        assertThat(status(id.toString())).isEqualTo("pending");
        assertThat(client().get("/api/admin/applications").status()).isEqualTo(401);

        // 被停用的超级管理员也不行：他的会话直接作废（每个请求都查账号能不能用），当作没登录
        var username = "u" + UUID.randomUUID().toString().substring(0, 8);
        var bossId = accounts.employee(code, username, uniqueEmail(username), "Disabled Boss");
        accounts.makeSuperadmin(bossId);
        var boss = signedIn(username + "@" + code);
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", bossId).update();
        assertThat(boss.get("/api/admin/applications").status()).isEqualTo(401);
    }

    @Test
    void otherCompanysApplicationIs404() {
        var acme = newCompanyCode();
        var acmeAdmin = superadmin(acme);
        var email = uniqueEmail("acme");
        var id = applyAndFind(acmeAdmin, acme, "HONG MING SOON", email);
        var kunzzAdmin = superadmin("kunzz");

        var approve = kunzzAdmin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "hms"));
        var edit = kunzzAdmin.patch("/api/admin/applications/" + id, Map.of("displayName", "Hacked"));
        var reject = kunzzAdmin.post("/api/admin/applications/" + id + "/reject", null);
        var list = kunzzAdmin.get("/api/admin/applications").json();

        assertThat(approve.status()).isEqualTo(404);
        assertThat(approve.code()).isEqualTo("application_not_found");
        assertThat(edit.status()).isEqualTo(404);
        assertThat(edit.code()).isEqualTo("application_not_found");
        assertThat(reject.status()).isEqualTo(404);
        assertThat(status(id)).isEqualTo("pending");
        assertThat(mail.to(email)).isEmpty();
        assertThat(ids(list)).doesNotContain(id);
        var name = jdbc.sql("SELECT display_name FROM users WHERE id = :id")
            .param("id", UUID.fromString(id)).query(String.class).single();
        assertThat(name).isEqualTo("HONG MING SOON");
        // 不存在的 id 和写错格式的 id 也是 404
        var unknown = acmeAdmin.post("/api/admin/applications/" + UUID.randomUUID() + "/approve", Map.of("username", "x1"));
        assertThat(unknown.status()).isEqualTo(404);
        assertThat(unknown.code()).isEqualTo("application_not_found");
        var malformed = acmeAdmin.post("/api/admin/applications/not-a-uuid/approve", Map.of("username", "x1"));
        assertThat(malformed.status()).isEqualTo(404);
        assertThat(malformed.code()).isEqualTo("application_not_found");
    }

    @Test
    void tempPasswordNotLogged(CapturedOutput output) {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var email = uniqueEmail("log");
        var id = applyAndFind(admin, code, "Log Check", email);

        var res = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "logcheck"));

        assertThat(res.status()).isEqualTo(200);
        var temp = mail.tempPassword(email);
        assertThat(output.getAll()).doesNotContain(temp);
    }

    @Test
    void mailFailureIsReported() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var email = uniqueEmail("fail");
        var id = applyAndFind(admin, code, "Mail Fails", email);
        mail.failFor(email);

        var res = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "mailfails"));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("mailSent").asBoolean()).isFalse();
        assertThat(status(id)).isEqualTo("active");
    }

    @Test
    void overLimitRecipientStillApprovesWithoutMail() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var email = uniqueEmail("limited");
        var id = applyAndFind(admin, code, "Limited", email);
        // 这个收件人这一小时已经收了 5 封管理员触发的邮件
        redis.opsForValue().set("chat:limit:mail:email:" + Tokens.sha256(email), "5", Duration.ofHours(1));

        var res = admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "limited"));

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("mailSent").asBoolean()).isFalse();
        assertThat(status(id)).isEqualTo("active");
        assertThat(mail.to(email)).isEmpty();
    }

    @Test
    void adminMailsAreNotLimitedByAdminIp() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var ids = new ArrayList<String>();
        var emails = new ArrayList<String>();
        for (int i = 0; i < 3; i++) {
            var email = uniqueEmail("ip");
            emails.add(email);
            ids.add(applyAndFind(admin, code, "Ip " + i, email));
        }
        // 管理员这个 IP 的邮件桶已经满了（同一台机器上刚有人连点了很多次申请）
        redis.opsForValue().set("chat:limit:mail:ip:127.0.0.1", "1000", Duration.ofHours(1));
        redis.opsForValue().set("chat:limit:mail:ip:0:0:0:0:0:0:0:1", "1000", Duration.ofHours(1));

        for (int i = 0; i < ids.size(); i++) {
            var res = admin.post("/api/admin/applications/" + ids.get(i) + "/approve", Map.of("username", "ip" + i));
            assertThat(res.json().path("mailSent").asBoolean()).as(res.body()).isTrue();
            assertThat(mail.to(emails.get(i))).hasSize(1);
        }
    }

    @Test
    void approveRevokesOutstandingResetLinks() {
        var code = newCompanyCode();
        var admin = superadmin(code);
        var email = uniqueEmail("reset");
        var id = applyAndFind(admin, code, "Reset Link", email);
        // 一条还没用的重设密码链接（比如很早以前的老账号留下的）
        var token = "stale-reset-token-" + UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO user_tokens (id, user_id, purpose, token_hash, expires_at)
                VALUES (:id, :user, 'reset_password', :hash, now() + interval '1 hour')
                """)
            .param("id", UUID.randomUUID()).param("user", UUID.fromString(id)).param("hash", Tokens.sha256(token))
            .update();

        assertThat(admin.post("/api/admin/applications/" + id + "/approve", Map.of("username", "resetlink")).status())
            .isEqualTo(200);

        var reset = client().post("/api/auth/password/reset", Map.of("token", token, "password", "brand-new-password-1"));
        assertThat(reset.status()).as(reset.body()).isEqualTo(410);
        assertThat(reset.code()).isEqualTo("token_invalid");
    }

    @Test
    void actionsAreRecorded() {
        var code = newCompanyCode();
        var username = "boss" + UUID.randomUUID().toString().substring(0, 6);
        var bossId = accounts.employee(code, username, uniqueEmail(username), "Boss");
        accounts.makeSuperadmin(bossId);
        var admin = signedIn(username + "@" + code);
        var approvedId = applyAndFind(admin, code, "Approved", uniqueEmail("approved"));
        var rejectedId = applyAndFind(admin, code, "Rejected", uniqueEmail("rejected"));

        admin.patch("/api/admin/applications/" + approvedId, Map.of("displayName", "Approved Person"));
        admin.post("/api/admin/applications/" + approvedId + "/approve", Map.of("username", "approved"));
        admin.post("/api/admin/applications/" + rejectedId + "/reject", null);

        assertThat(actions(approvedId)).containsExactly("edit_application:" + bossId, "approve:" + bossId);
        assertThat(actions(rejectedId)).containsExactly("reject:" + bossId);
        var companies = jdbc.sql("SELECT DISTINCT company_id FROM admin_actions WHERE target_user_id IN (:a, :r)")
            .param("a", UUID.fromString(approvedId)).param("r", UUID.fromString(rejectedId))
            .query(UUID.class).list();
        assertThat(companies).containsExactly(accounts.company(code));
    }

    // ---- 工具 ----

    /** 公司里一个超级管理员（随机用户名），返回已登录的客户端。 */
    private ApiClient superadmin(String code) {
        var username = "a" + UUID.randomUUID().toString().substring(0, 8);
        var id = accounts.employee(code, username, uniqueEmail(username), "Admin " + username);
        accounts.makeSuperadmin(id);
        return signedIn(username + "@" + code);
    }

    private void apply(String code, String displayName, String email) {
        apply(code, displayName, email, "en");
    }

    private void apply(String code, String displayName, String email, String locale) {
        var body = new HashMap<String, Object>();
        body.put("displayName", displayName);
        body.put("email", email);
        body.put("locale", locale);
        body.put("policyVersion", policyVersion);
        var res = client().post("/api/companies/" + code + "/applications", body);
        assertThat(res.status()).as(res.body()).isEqualTo(202);
    }

    private String applyAndFind(ApiClient admin, String code, String displayName, String email) {
        return applyAndFind(admin, code, displayName, email, "en");
    }

    /** 申请，再从管理后台的列表里按邮箱找到这条申请的 id。 */
    private String applyAndFind(ApiClient admin, String code, String displayName, String email, String locale) {
        apply(code, displayName, email, locale);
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
        return jdbc.sql("SELECT action || ':' || actor_id FROM admin_actions WHERE target_user_id = :t ORDER BY id")
            .param("t", UUID.fromString(targetId)).query(String.class).list();
    }

    private static List<String> names(JsonNode list) {
        var names = new ArrayList<String>();
        list.forEach(item -> names.add(item.path("displayName").asString()));
        return names;
    }

    private static List<String> ids(JsonNode list) {
        var ids = new ArrayList<String>();
        list.forEach(item -> ids.add(item.path("id").asString()));
        return ids;
    }

    private static String newCompanyCode() {
        return "acme-" + UUID.randomUUID().toString().substring(0, 8);
    }
}
