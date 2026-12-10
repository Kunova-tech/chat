package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.shared.mail.MailMessage;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 管理员添加员工（邮件发临时密码，第一次登录先换成自己的密码）、改员工的邮箱。
 * 数据库是所有测试共用的：每个用例用不重复的邮箱。
 */
class AdminAddAndEmailTests extends IntegrationTest {

    private static final String NEW_PASSWORD = "Brand-new-password";

    @Autowired
    JdbcClient jdbc;

    record Admin(ApiClient client, UUID id) {
    }

    @Test
    void addEmployeeMailsATempPassword() {
        var admin = superadmin();
        var email = uniqueEmail("bob");

        var res = admin.client().post("/api/admin/employees", Map.of("displayName", "  Bob Tan ",
            "email", "  " + email.toUpperCase(Locale.ROOT) + " ", "locale", "en", "phone", " 012-345 6789 ",
            "department", " Finance "));

        assertThat(res.status()).as(res.body()).isEqualTo(201);
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        var employee = res.json().path("employee");
        assertThat(employee.path("email").asString()).isEqualTo(email);
        assertThat(employee.path("displayName").asString()).isEqualTo("Bob Tan");
        assertThat(employee.path("passwordSet").asBoolean()).isFalse();
        assertThat(employee.path("status").asString()).isEqualTo("active");
        assertThat(employee.path("superadmin").asBoolean()).isFalse();
        assertThat(employee.path("phone").asString()).isEqualTo("012-345 6789");
        assertThat(employee.path("department").path("nameEn").asString()).isEqualTo("Finance");
        assertThat(employee.path("jobTitle").isMissingNode()).isTrue();
        var letter = mail.last(email);
        assertThat(letter.text()).contains(email).contains("/login").doesNotContain("token=");
        var temp = mail.tempPassword(email);
        assertThat(temp).hasSize(10);
        assertBilingualCredentials(letter, temp);

        var bob = client();
        var login = bob.post("/api/auth/login", Map.of("email", email, "password", temp));
        assertThat(login.status()).as(login.body()).isEqualTo(200);
        assertThat(login.json().path("mustChangePassword").asBoolean()).isTrue();
        var row = jdbc.sql("SELECT locale, company_role FROM users WHERE email = :e").param("e", email)
            .query().singleRow();
        assertThat(row.get("locale")).isEqualTo("en");
        assertThat(row.get("company_role")).isNull();
    }

    @Test
    void tempPasswordSessionMustSetOwnPasswordFirst() {
        var admin = superadmin();
        var email = uniqueEmail("first");
        add(admin, email);
        var temp = mail.tempPassword(email);
        var device = client();
        var other = client();
        assertThat(login(device, email, temp).status()).isEqualTo(200);
        assertThat(login(other, email, temp).status()).isEqualTo(200);

        var blocked = device.get("/api/teams");
        assertThat(blocked.status()).isEqualTo(403);
        assertThat(blocked.code()).isEqualTo("password_change_required");
        assertThat(device.get("/api/me").status()).isEqualTo(200);
        var same = device.post("/api/me/password/initial", Map.of("newPassword", temp));
        assertThat(same.status()).isEqualTo(400);
        var weak = device.post("/api/me/password/initial", Map.of("newPassword", "short"));
        assertThat(weak.status()).isEqualTo(400);

        var set = device.post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD));

        assertThat(set.status()).as(set.body()).isEqualTo(204);
        var me = device.get("/api/me").json();
        assertThat(me.path("mustChangePassword").asBoolean()).isFalse();
        assertThat(me.path("policyAccepted").asBoolean()).isFalse();
        assertThat(device.get("/api/teams").status()).isEqualTo(200);
        // 别的设备（也是拿临时密码登录的）退出了
        assertThat(other.get("/api/me").status()).isEqualTo(401);
        assertThat(login(client(), email, temp).status()).isEqualTo(401);
        var again = login(client(), email, NEW_PASSWORD);
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.json().path("mustChangePassword").asBoolean()).isFalse();
        var listed = admin.client().get("/api/admin/employees").json();
        for (var e : listed) {
            if (e.path("email").asString().equals(email)) {
                assertThat(e.path("passwordSet").asBoolean()).isTrue();
            }
        }
        // 已经换过了：再调一次是 409
        var twice = device.post("/api/me/password/initial", Map.of("newPassword", "Another-one-2"));
        assertThat(twice.status()).isEqualTo(409);
        assertThat(twice.code()).isEqualTo("password_already_set");
    }

    @Test
    void normalSessionCannotUseInitialPassword() {
        var email = uniqueEmail("normal");
        accounts.employee(email, "Normal");
        var device = signedIn(email);

        var res = device.post("/api/me/password/initial", Map.of("newPassword", NEW_PASSWORD));

        assertThat(res.status()).isEqualTo(409);
        assertThat(res.code()).isEqualTo("password_already_set");
        assertThat(device.get("/api/me").json().path("mustChangePassword").asBoolean()).isFalse();
    }

    @Test
    void expiredTempPasswordIs401() {
        var admin = superadmin();
        var email = uniqueEmail("late");
        add(admin, email);
        var temp = mail.tempPassword(email);
        jdbc.sql("UPDATE users SET temp_password_expires_at = now() - interval '1 minute' WHERE email = :e")
            .param("e", email).update();

        var res = login(client(), email, temp);
        var wrong = login(client(), email, "Wrong-password-1");

        assertThat(res.status()).isEqualTo(401);
        assertThat(res.code()).isEqualTo("temp_password_expired");
        assertThat(wrong.code()).isEqualTo("invalid_credentials");
    }

    @Test
    void resendTempPasswordVoidsTheOldOne() {
        var admin = superadmin();
        var email = uniqueEmail("again");
        var id = UUID.fromString(add(admin, email).json().path("employee").path("id").asString());
        var first = mail.tempPassword(email);
        var device = client();
        assertThat(login(device, email, first).status()).isEqualTo(200);

        var res = admin.client().post("/api/admin/employees/" + id + "/send-password-link", null);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        var second = mail.tempPassword(email);
        assertThat(second).isNotEqualTo(first);
        assertThat(device.get("/api/me").status()).isEqualTo(401);
        assertThat(login(client(), email, first).status()).isEqualTo(401);
        assertThat(login(client(), email, second).status()).isEqualTo(200);
        assertThat(actions(id)).containsExactly("add_employee:" + admin.id(), "send_temp_password:" + admin.id());
    }

    @Test
    void forgotPasswordReplacesTheTempPassword() {
        var admin = superadmin();
        var email = uniqueEmail("forgot");
        add(admin, email);
        var temp = mail.tempPassword(email);

        assertThat(client().post("/api/auth/password/forgot", Map.of("email", email)).status()).isEqualTo(202);
        var reset = client().post("/api/auth/password/reset", Map.of("token", mail.lastToken(email),
            "password", NEW_PASSWORD));

        assertThat(reset.status()).as(reset.body()).isEqualTo(204);
        assertThat(login(client(), email, temp).status()).isEqualTo(401);
        var signedIn = login(client(), email, NEW_PASSWORD);
        assertThat(signedIn.status()).isEqualTo(200);
        assertThat(signedIn.json().path("mustChangePassword").asBoolean()).isFalse();
    }

    @Test
    void addEmployeeDefaultsToChinese() {
        var admin = superadmin();
        var email = uniqueEmail("zh");

        var res = admin.client().post("/api/admin/employees", Map.of("displayName", "Zhang", "email", email));

        assertThat(res.status()).as(res.body()).isEqualTo(201);
        assertThat(jdbc.sql("SELECT locale FROM users WHERE email = :e").param("e", email).query(String.class)
            .single()).isEqualTo("zh-CN");
    }

    @Test
    void credentialsMailIsBilingualForChineseAccountsToo() {
        var admin = superadmin();
        var email = uniqueEmail("zhmail");

        var res = admin.client().post("/api/admin/employees", Map.of("displayName", "Zhang San", "email", email));

        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var letter = mail.last(email);
        assertBilingualCredentials(letter, mail.tempPassword(email));
        assertThat(letter.text()).startsWith("Zhang San，你好 / Hi Zhang San,");
    }

    @Test
    void resentCredentialsMailIsBilingual() {
        var admin = superadmin();
        var email = uniqueEmail("resend");
        var id = UUID.fromString(add(admin, email).json().path("employee").path("id").asString());

        var res = admin.client().post("/api/admin/employees/" + id + "/send-password-link", null);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertBilingualCredentials(mail.last(email), mail.tempPassword(email));
    }

    @Test
    void addEmployeeChecksInput() {
        var admin = superadmin().client();

        for (var body : List.<Map<String, Object>>of(
            Map.of("displayName", "", "email", uniqueEmail("a")),
            Map.of("displayName", "Ann", "email", "not-an-email"),
            Map.of("displayName", "Ann", "email", uniqueEmail("a"), "locale", "fr"),
            Map.of("displayName", "Line\nBreak", "email", uniqueEmail("a")),
            Map.of("displayName", "Ann", "email", uniqueEmail("a"), "phone", "call me"),
            Map.of("displayName", "Ann", "email", uniqueEmail("a"), "department", "x".repeat(65)),
            Map.of("email", uniqueEmail("a")))) {
            var res = admin.post("/api/admin/employees", body);
            assertThat(res.status()).as("%s: %s", body, res.body()).isEqualTo(400);
        }
    }

    @Test
    void addEmployeeConflicts() {
        var admin = superadmin();
        var existing = uniqueEmail("exists");
        accounts.employee(existing, "Exists");
        var disabled = uniqueEmail("disabled");
        var disabledId = accounts.employee(disabled, "Disabled");
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", disabledId).update();
        var applicant = uniqueEmail("applicant");
        var applicationId = accounts.pending(applicant, "Applicant");
        var rejected = uniqueEmail("rejected");
        var rejectedId = accounts.employee(rejected, "Rejected");
        jdbc.sql("UPDATE users SET status = 'rejected' WHERE id = :id").param("id", rejectedId).update();

        var taken = add(admin, existing);
        assertThat(taken.status()).isEqualTo(409);
        assertThat(taken.code()).isEqualTo("email_taken");
        assertThat(add(admin, existing.toUpperCase(Locale.ROOT)).code()).isEqualTo("email_taken");
        var gone = add(admin, disabled);
        assertThat(gone.status()).isEqualTo(409);
        assertThat(gone.code()).isEqualTo("email_taken");
        assertThat(mail.to(existing)).isEmpty();

        // 以前留下的申请不挡：那一行当作被拒，建一个新账号
        var fromApplication = add(admin, applicant);
        assertThat(fromApplication.status()).as(fromApplication.body()).isEqualTo(201);
        assertThat(fromApplication.json().path("employee").path("id").asString()).isNotEqualTo(applicationId.toString());
        assertThat(jdbc.sql("SELECT status FROM users WHERE id = :id").param("id", applicationId).query(String.class)
            .single()).isEqualTo("rejected");
        assertThat(mail.tempPassword(applicant)).isNotBlank();

        var again = add(admin, rejected);
        assertThat(again.status()).as(again.body()).isEqualTo(201);
        assertThat(mail.tempPassword(rejected)).isNotBlank();
    }

    @Test
    void addEmployeeIsRecorded() {
        var admin = superadmin();
        var email = uniqueEmail("rec");

        var res = add(admin, email);

        assertThat(res.status()).isEqualTo(201);
        var id = UUID.fromString(res.json().path("employee").path("id").asString());
        assertThat(actions(id)).containsExactly("add_employee:" + admin.id());
    }

    @Test
    void employeesCannotAdd() {
        var worker = employee("Plain Worker");
        var email = uniqueEmail("nope");

        var res = worker.post("/api/admin/employees", Map.of("displayName", "Nope", "email", email));

        assertThat(res.status()).isEqualTo(404);
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email = :e").param("e", email).query(Long.class)
            .single()).isZero();
        var change = worker.put("/api/admin/employees/" + UUID.randomUUID() + "/email",
            Map.of("email", uniqueEmail("nope")));
        assertThat(change.status()).isEqualTo(404);
        assertThat(change.code()).isEqualTo("not_found");
    }

    @Test
    void addEmployeeMailFailureStillAdds() {
        var admin = superadmin();
        var email = uniqueEmail("nomail");
        mail.failFor(email);

        var res = add(admin, email);

        assertThat(res.status()).as(res.body()).isEqualTo(201);
        assertThat(res.json().path("mailSent").asBoolean()).isFalse();
        assertThat(jdbc.sql("SELECT count(*) FROM users WHERE email = :e").param("e", email).query(Long.class)
            .single()).isOne();
    }

    @Test
    void changeEmailBeforePasswordSendsANewTempPassword() {
        var admin = superadmin();
        var oldEmail = uniqueEmail("old");
        var id = UUID.fromString(add(admin, oldEmail).json().path("employee").path("id").asString());
        var oldTemp = mail.tempPassword(oldEmail);
        var newEmail = uniqueEmail("new");

        var res = change(admin, id, "  " + newEmail.toUpperCase(Locale.ROOT) + " ");

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("employee").path("email").asString()).isEqualTo(newEmail);
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        assertThat(mail.to(oldEmail)).hasSize(1);
        var newTemp = mail.tempPassword(newEmail);
        assertThat(newTemp).isNotEqualTo(oldTemp);
        assertThat(login(client(), newEmail, oldTemp).status()).isEqualTo(401);
        assertThat(login(client(), newEmail, newTemp).status()).isEqualTo(200);
    }

    @Test
    void changeEmailOfDisabledAccountWithoutPasswordSendsNothing() {
        var admin = superadmin();
        var oldEmail = uniqueEmail("off");
        var id = UUID.fromString(add(admin, oldEmail).json().path("employee").path("id").asString());
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", id).update();
        var newEmail = uniqueEmail("off-new");

        var res = change(admin, id, newEmail);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("employee").path("email").asString()).isEqualTo(newEmail);
        assertThat(mail.to(newEmail)).isEmpty();
        assertThat(mail.last(oldEmail).subject()).isEqualTo("Your Chat sign-in email was changed");
    }

    @Test
    void changeEmailAfterPasswordNotifiesOldAddress() {
        var admin = superadmin();
        var oldEmail = uniqueEmail("had");
        var id = accounts.employee(oldEmail, "Has Password");
        var device = signedIn(oldEmail);
        var newEmail = uniqueEmail("moved");

        var res = change(admin, id, newEmail);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        var note = mail.last(oldEmail);
        assertThat(note.text()).contains(newEmail);
        assertThat(mail.to(newEmail)).isEmpty();
        assertThat(device.get("/api/me").status()).isEqualTo(200);
        assertThat(client().post("/api/auth/login", Map.of("email", newEmail, "password", PASSWORD)).status())
            .isEqualTo(200);
        var old = client().post("/api/auth/login", Map.of("email", oldEmail, "password", PASSWORD));
        assertThat(old.status()).isEqualTo(401);
        assertThat(old.code()).isEqualTo("invalid_credentials");
    }

    @Test
    void changeEmailRevokesOutstandingResetLink() {
        var admin = superadmin();
        var oldEmail = uniqueEmail("reset");
        var id = accounts.employee(oldEmail, "Reset Link");
        assertThat(client().post("/api/auth/password/forgot", Map.of("email", oldEmail)).status()).isLessThan(300);
        var resetToken = mail.lastToken(oldEmail);

        assertThat(change(admin, id, uniqueEmail("after")).status()).isEqualTo(200);

        var reset = client().post("/api/auth/password/reset", Map.of("token", resetToken, "password", NEW_PASSWORD));
        assertThat(reset.status()).isEqualTo(410);
    }

    @Test
    void changeEmailConflicts() {
        var admin = superadmin();
        var mine = uniqueEmail("mine");
        var id = accounts.employee(mine, "Mine");
        var other = uniqueEmail("other");
        accounts.employee(other, "Other");

        var taken = change(admin, id, other);
        assertThat(taken.status()).isEqualTo(409);
        assertThat(taken.code()).isEqualTo("email_taken");
        assertThat(email(id)).isEqualTo(mine);

        var same = change(admin, id, mine.toUpperCase(Locale.ROOT));
        assertThat(same.status()).as(same.body()).isEqualTo(200);
        assertThat(same.json().path("mailSent").asBoolean()).isFalse();
        assertThat(same.json().path("employee").path("email").asString()).isEqualTo(mine);
        assertThat(actions(id)).isEmpty();
        assertThat(mail.to(mine)).isEmpty();
    }

    @Test
    void changeEmailUnknownEmployeeIs404() {
        var admin = superadmin();
        var pending = accounts.pending(uniqueEmail("pending"), "P");

        for (var id : List.of(UUID.randomUUID().toString(), pending.toString(), "not-a-uuid")) {
            var res = admin.client().put("/api/admin/employees/" + id + "/email", Map.of("email", uniqueEmail("x")));
            assertThat(res.status()).as(id).isEqualTo(404);
            assertThat(res.code()).isEqualTo("employee_not_found");
        }
    }

    @Test
    void changeEmailChecksInput() {
        var admin = superadmin();
        var email = uniqueEmail("valid");
        var id = accounts.employee(email, "Valid");

        for (var bad : List.of("", "   ", "not-an-email", "a".repeat(250) + "@example.test")) {
            var res = admin.client().put("/api/admin/employees/" + id + "/email", Map.of("email", bad));
            assertThat(res.status()).as(bad, res.body()).isEqualTo(400);
        }
        assertThat(email(id)).isEqualTo(email);
    }

    @Test
    void adminCanChangeOwnEmail() {
        var admin = superadmin();
        var newEmail = uniqueEmail("self");

        var res = change(admin, admin.id(), newEmail);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(admin.client().get("/api/me").status()).isEqualTo(200);
        assertThat(admin.client().get("/api/admin/employees").status()).isEqualTo(200);
        assertThat(client().post("/api/auth/login", Map.of("email", newEmail, "password", PASSWORD)).status())
            .isEqualTo(200);
    }

    @Test
    void changeEmailIsRecorded() {
        var admin = superadmin();
        var id = accounts.employee(uniqueEmail("rec"), "Recorded");

        assertThat(change(admin, id, uniqueEmail("rec2")).status()).isEqualTo(200);

        assertThat(actions(id)).containsExactly("change_email:" + admin.id());
    }

    @Test
    void mailFailureStillChanges() {
        var admin = superadmin();
        var oldEmail = uniqueEmail("failing");
        var id = accounts.employee(oldEmail, "Mail Fails");
        mail.failFor(oldEmail);
        var newEmail = uniqueEmail("failing-new");

        var res = change(admin, id, newEmail);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("mailSent").asBoolean()).isFalse();
        assertThat(email(id)).isEqualTo(newEmail);
    }

    // ---- 工具 ----

    private Admin superadmin() {
        var email = uniqueEmail("admin");
        var id = accounts.employee(email, "Admin " + email);
        accounts.makeSuperadmin(id);
        return new Admin(signedIn(email), id);
    }

    /** 登录信息邮件：标题和正文中英文都有，中文在英文上面，临时密码在两段里一模一样。 */
    private static void assertBilingualCredentials(MailMessage letter, String temp) {
        assertThat(letter.subject()).isEqualTo("你的 Chat 登录信息 / Your Chat sign-in details");
        var text = letter.text();
        assertThat(text).contains("临时密码：" + temp + "\n").contains("Temporary password: " + temp + "\n");
        assertThat(text.indexOf("临时密码：")).isLessThan(text.indexOf("Temporary password: "));
        assertThat(text).contains("你的 Chat 账号已经开通").contains("Your Chat account is ready");
        assertThat(text).contains("72 小时").contains("72 hours");
        assertThat(text.split("\\Q" + temp + "\\E", -1)).hasSize(3);
        assertThat(letter.html()).contains("去登录 / Sign in");
    }

    private ApiClient.Response add(Admin admin, String email) {
        return admin.client().post("/api/admin/employees", Map.of("displayName", "New Person", "email", email,
            "locale", "en"));
    }

    private static ApiClient.Response login(ApiClient client, String email, String password) {
        return client.post("/api/auth/login", Map.of("email", email, "password", password));
    }

    private ApiClient.Response change(Admin admin, UUID id, String email) {
        return admin.client().put("/api/admin/employees/" + id + "/email", Map.of("email", email));
    }

    private String email(UUID id) {
        return jdbc.sql("SELECT email FROM users WHERE id = :id").param("id", id).query(String.class).single();
    }

    private List<String> actions(UUID targetId) {
        return jdbc.sql("SELECT action || ':' || actor_id FROM admin_actions WHERE target_user_id = :id AND team_id IS NULL ORDER BY id")
            .param("id", targetId).query(String.class).list();
    }
}
