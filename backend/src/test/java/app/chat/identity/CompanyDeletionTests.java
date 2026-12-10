package app.chat.identity;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * 永久删除公司（ADR-0025）：要先停用；删掉这家公司的账号、团队、频道、私聊、消息、文件（磁盘上也删），
 * 别家公司的东西一点不动。自己所在的公司、有超级管理员的公司不能删；别人调一律 404。
 */
class CompanyDeletionTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Value("${chat.files.root}")
    Path filesRoot;

    @Test
    void deletesEverythingOfADisabledCompanyAndNothingElse() {
        var boss = platformAdmin();

        // 别家公司（kunzz）的两个人在私聊：删完以后要原样还在
        var keeper = employee("Keeper");
        var friend = employee("Friend");
        var keptChat = chat(keeper, friend);
        send(keeper, keptChat, "我们还在");

        // 要删的公司：一个管理员、两个员工，一个团队（频道里有消息），一个私聊（有消息和文件）
        var code = "del" + UUID.randomUUID().toString().substring(0, 8);
        var adminId = accounts.elsewhere(code, uniqueEmail("del-boss"), "Del Boss");
        accounts.makeSuperadmin(adminId);
        var annEmail = uniqueEmail("del-ann");
        var benEmail = uniqueEmail("del-ben");
        var annId = accounts.elsewhere(code, annEmail, "Del Ann");
        var benId = accounts.elsewhere(code, benEmail, "Del Ben");
        var companyId = accounts.companyOf(annId);
        var admin = signedIn(jdbc.sql("SELECT email FROM users WHERE id = :id").param("id", adminId)
            .query(String.class).single());
        var ann = signedIn(annEmail);
        var ben = signedIn(benEmail);

        var team = admin.post("/api/teams", Map.of("name", "Doomed " + code, "memberIds", List.of(annId, benId),
            "leaderIds", List.of(annId)));
        assertThat(team.status()).as(team.body()).isEqualTo(201);
        var teamId = team.json().path("id").asString();
        String channelId = null;
        for (var c : ann.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                channelId = c.path("id").asString();
            }
        }
        assertThat(channelId).isNotNull();
        send(ann, channelId, "频道里的消息");

        // 管理员建的部门，安排了 ann：部门表连着公司，要一起删掉
        var dept = admin.post("/api/admin/departments", Map.of("nameZh", "销售部"));
        assertThat(dept.status()).as(dept.body()).isIn(200, 201);
        jdbc.sql("UPDATE users SET department_id = :d WHERE id = :u")
            .param("d", UUID.fromString(dept.json().path("id").asString())).param("u", annId).update();

        var privateChat = chat(ann, ben);
        var upload = ann.upload("/api/conversations/" + privateChat + "/attachments", "note.txt", "text/plain",
            "secret".getBytes(StandardCharsets.UTF_8));
        assertThat(upload.status()).as(upload.body()).isEqualTo(201);
        var fileId = upload.json().path("id").asString();
        var sent = ann.post("/api/conversations/" + privateChat + "/messages", Map.of("clientMsgId",
            UUID.randomUUID().toString(), "body", "带文件", "attachmentIds", List.of(fileId)));
        assertThat(sent.status()).as(sent.body()).isEqualTo(201);
        var objectKey = jdbc.sql("SELECT object_key FROM attachments WHERE id = :id")
            .param("id", UUID.fromString(fileId)).query(String.class).single();
        assertThat(Files.exists(filesRoot.resolve(objectKey))).isTrue();

        // 还能用的公司不能删
        var early = boss.delete("/api/platform/companies/" + companyId);
        assertThat(early.status()).isEqualTo(409);
        assertThat(early.code()).isEqualTo("company_not_disabled");

        assertThat(boss.post("/api/platform/companies/" + companyId + "/disable", null).status()).isEqualTo(204);
        var deleted = boss.delete("/api/platform/companies/" + companyId);

        assertThat(deleted.status()).as(deleted.body()).isEqualTo(204);
        var users = List.of(adminId, annId, benId).toArray(UUID[]::new);
        assertThat(count("SELECT count(*) FROM companies WHERE id = :v", companyId)).isZero();
        assertThat(count("SELECT count(*) FROM users WHERE company_id = :v", companyId)).isZero();
        assertThat(count("SELECT count(*) FROM teams WHERE company_id = :v", companyId)).isZero();
        assertThat(count("SELECT count(*) FROM departments WHERE company_id = :v", companyId)).isZero();
        assertThat(count("SELECT count(*) FROM conversations WHERE id = :v", UUID.fromString(channelId))).isZero();
        assertThat(count("SELECT count(*) FROM conversations WHERE id = :v", UUID.fromString(privateChat))).isZero();
        assertThat(jdbc.sql("SELECT count(*) FROM messages WHERE sender_id = ANY(:u)").param("u", users)
            .query(Long.class).single()).isZero();
        assertThat(count("SELECT count(*) FROM attachments WHERE id = :v", UUID.fromString(fileId))).isZero();
        assertThat(Files.exists(filesRoot.resolve(objectKey))).as("file on disk").isFalse();
        assertThat(count("SELECT count(*) FROM admin_actions WHERE company_id = :v", companyId)).isZero();
        // 记在超级管理员自己的公司下
        assertThat(jdbc.sql("""
                SELECT count(*) FROM admin_actions WHERE actor_id = :actor AND action = 'delete_company'
                """).param("actor", UUID.fromString(idOf(boss))).query(Long.class).single()).isEqualTo(1);

        // 别家公司的私聊和消息都还在
        assertThat(count("SELECT count(*) FROM conversations WHERE id = :v", UUID.fromString(keptChat))).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM messages WHERE conversation_id = :v", UUID.fromString(keptChat)))
            .isGreaterThanOrEqualTo(1);
        assertThat(friend.get("/api/conversations/" + keptChat).status()).isEqualTo(200);
        // 列表里没有了，再删一次 404
        for (var c : boss.get("/api/platform/companies").json()) {
            assertThat(c.path("id").asString()).isNotEqualTo(companyId.toString());
        }
        var again = boss.delete("/api/platform/companies/" + companyId);
        assertThat(again.status()).isEqualTo(404);
        assertThat(again.code()).isEqualTo("company_not_found");
        // 那家公司的人登录不了
        assertThat(client().post("/api/auth/login", Map.of("email", annEmail, "password", PASSWORD)).status())
            .isEqualTo(401);
    }

    @Test
    void ownCompanyAndCompaniesWithASuperAdminCannotBeDeleted() {
        var boss = platformAdmin();
        var kunzz = accounts.company("kunzz");

        var own = boss.delete("/api/platform/companies/" + kunzz);
        assertThat(own.status()).isEqualTo(409);
        assertThat(own.code()).isEqualTo("cannot_delete_own_company");

        var code = "keep" + UUID.randomUUID().toString().substring(0, 8);
        var superId = accounts.elsewhere(code, uniqueEmail("keep-super"), "Keep Super");
        var companyId = accounts.companyOf(superId);
        jdbc.sql("UPDATE companies SET disabled_at = now() WHERE id = :id").param("id", companyId).update();
        accounts.makePlatformAdmin(superId);
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", superId).update();

        // 停用了的超级管理员也算
        var guarded = boss.delete("/api/platform/companies/" + companyId);
        assertThat(guarded.status()).isEqualTo(409);
        assertThat(guarded.code()).isEqualTo("company_has_platform_admin");
        assertThat(count("SELECT count(*) FROM users WHERE id = :v", superId)).isEqualTo(1);

        assertThat(boss.delete("/api/platform/companies/" + UUID.randomUUID()).code()).isEqualTo("company_not_found");
    }

    @Test
    void othersGet404() {
        var code = "other" + UUID.randomUUID().toString().substring(0, 8);
        var companyId = accounts.companyOf(accounts.elsewhere(code, uniqueEmail("o"), "O"));
        jdbc.sql("UPDATE companies SET disabled_at = now() WHERE id = :id").param("id", companyId).update();

        for (var client : List.of(employee("Plain"), companyAdmin())) {
            assertThat(client.delete("/api/platform/companies/" + companyId).status()).isEqualTo(404);
        }
        assertThat(client().delete("/api/platform/companies/" + companyId).status()).isEqualTo(401);
        assertThat(count("SELECT count(*) FROM companies WHERE id = :v", companyId)).isEqualTo(1);
    }

    /** kunzz 里一个超级管理员（随机邮箱），返回已登录的客户端。 */
    private ApiClient platformAdmin() {
        var email = uniqueEmail("super");
        accounts.makePlatformAdmin(accounts.employee(email, "Super Admin"));
        return signedIn(email);
    }

    private static String chat(ApiClient from, ApiClient to) {
        var res = from.post("/api/chats", Map.of("userIds", List.of(idOf(to))));
        assertThat(res.status()).as(res.body()).isIn(200, 201);
        return res.json().path("id").asString();
    }

    private static void send(ApiClient from, String conversationId, String body) {
        var res = from.post("/api/conversations/" + conversationId + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", body));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
    }

    private long count(String sql, UUID value) {
        return jdbc.sql(sql).param("v", value).query(Long.class).single();
    }
}
