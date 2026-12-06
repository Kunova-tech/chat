package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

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
 * 管理员直接添加员工、改员工的邮箱。数据库是所有测试共用的：每个用例用不重复的邮箱。
 */
class AdminAddAndEmailTests extends IntegrationTest {

    private static final String NEW_PASSWORD = "brand-new-password";

    @Autowired
    JdbcClient jdbc;

    record Admin(ApiClient client, UUID id) {
    }

    @Test
    void addEmployeeMailsALink() {
        var admin = superadmin();
        var email = uniqueEmail("bob");

        var res = admin.client().post("/api/admin/employees", Map.of("displayName", "  Bob Tan ",
            "email", "  " + email.toUpperCase(Locale.ROOT) + " ", "locale", "en"));

        assertThat(res.status()).as(res.body()).isEqualTo(201);
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        var employee = res.json().path("employee");
        assertThat(employee.path("email").asString()).isEqualTo(email);
        assertThat(employee.path("displayName").asString()).isEqualTo("Bob Tan");
        assertThat(employee.path("passwordSet").asBoolean()).isFalse();
        assertThat(employee.path("status").asString()).isEqualTo("active");
        assertThat(employee.path("superadmin").asBoolean()).isFalse();
        assertThat(mail.last(email).subject()).isNotBlank();

        var bob = client();
        var set = bob.post("/api/auth/password/set", Map.of("token", mail.setPasswordToken(email),
            "password", NEW_PASSWORD));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(bob.get("/api/me").json().path("policyAccepted").asBoolean()).isFalse();
        var row = jdbc.sql("SELECT locale, company_role FROM users WHERE email = :e").param("e", email)
            .query().singleRow();
        assertThat(row.get("locale")).isEqualTo("en");
        assertThat(row.get("company_role")).isNull();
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
    void addEmployeeChecksInput() {
        var admin = superadmin().client();

        for (var body : List.<Map<String, Object>>of(
            Map.of("displayName", "", "email", uniqueEmail("a")),
            Map.of("displayName", "Ann", "email", "not-an-email"),
            Map.of("displayName", "Ann", "email", uniqueEmail("a"), "locale", "fr"),
            Map.of("displayName", "Line\nBreak", "email", uniqueEmail("a")),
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
        assertThat(client().post("/api/applications", Map.of("displayName", "Applicant", "email", applicant,
            "locale", "en", "policyVersion", policyVersion)).status()).isEqualTo(202);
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
        var pending = add(admin, applicant);
        assertThat(pending.status()).isEqualTo(409);
        assertThat(pending.code()).isEqualTo("application_pending");
        assertThat(mail.to(existing)).isEmpty();
        assertThat(mail.to(applicant)).isEmpty();

        var again = add(admin, rejected);
        assertThat(again.status()).as(again.body()).isEqualTo(201);
        assertThat(mail.setPasswordToken(rejected)).isNotBlank();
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
    void changeEmailBeforePasswordMovesTheLink() {
        var admin = superadmin();
        var oldEmail = uniqueEmail("old");
        var id = UUID.fromString(add(admin, oldEmail).json().path("employee").path("id").asString());
        var oldToken = mail.setPasswordToken(oldEmail);
        var newEmail = uniqueEmail("new");

        var res = change(admin, id, "  " + newEmail.toUpperCase(Locale.ROOT) + " ");

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("employee").path("email").asString()).isEqualTo(newEmail);
        assertThat(res.json().path("mailSent").asBoolean()).isTrue();
        var oldCheck = client().post("/api/auth/password/set/check", Map.of("token", oldToken));
        assertThat(oldCheck.status()).isEqualTo(410);
        assertThat(mail.to(oldEmail)).hasSize(1);
        var newToken = mail.setPasswordToken(newEmail);
        var person = client();
        var set = person.post("/api/auth/password/set", Map.of("token", newToken, "password", NEW_PASSWORD));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(client().post("/api/auth/login", Map.of("email", newEmail, "password", NEW_PASSWORD)).status())
            .isEqualTo(200);
    }

    @Test
    void changeEmailOfDisabledAccountWithoutPasswordSendsNoLink() {
        var admin = superadmin();
        var oldEmail = uniqueEmail("off");
        var id = UUID.fromString(add(admin, oldEmail).json().path("employee").path("id").asString());
        var oldToken = mail.setPasswordToken(oldEmail);
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", id).update();
        var newEmail = uniqueEmail("off-new");

        var res = change(admin, id, newEmail);

        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("employee").path("email").asString()).isEqualTo(newEmail);
        assertThat(mail.to(newEmail)).isEmpty();
        assertThat(client().post("/api/auth/password/set/check", Map.of("token", oldToken)).status()).isEqualTo(410);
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
        var applicant = uniqueEmail("applicant");
        assertThat(client().post("/api/applications", Map.of("displayName", "Applicant", "email", applicant,
            "locale", "en", "policyVersion", policyVersion)).status()).isEqualTo(202);

        var taken = change(admin, id, other);
        assertThat(taken.status()).isEqualTo(409);
        assertThat(taken.code()).isEqualTo("email_taken");
        var pending = change(admin, id, applicant);
        assertThat(pending.status()).isEqualTo(409);
        assertThat(pending.code()).isEqualTo("application_pending");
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
        var pendingEmail = uniqueEmail("pending");
        client().post("/api/applications", Map.of("displayName", "P", "email", pendingEmail, "locale", "en",
            "policyVersion", policyVersion));
        var pending = jdbc.sql("SELECT id FROM users WHERE email = :e").param("e", pendingEmail).query(UUID.class)
            .single();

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

    private ApiClient.Response add(Admin admin, String email) {
        return admin.client().post("/api/admin/employees", Map.of("displayName", "New Person", "email", email,
            "locale", "en"));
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
