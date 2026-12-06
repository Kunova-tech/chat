package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 全公司聊天：私聊和小群不属于团队，只要是 kunzz 的在职同事就能开；不是成员一律 404。 */
class ChatFlowTests extends IntegrationTest {

    @Autowired
    private JdbcClient jdbc;

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    private static ApiClient.Response openChat(ApiClient client, String... userIds) {
        return client.post("/api/chats", Map.of("userIds", List.of(userIds)));
    }

    private static ApiClient.Response send(ApiClient client, String conversationId, String body) {
        return client.post("/api/conversations/" + conversationId + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", body));
    }

    private void disable(String userId) {
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", UUID.fromString(userId)).update();
    }

    @Test
    void twoPeopleWithNoTeamCanChat() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var benId = me(ben);

        var opened = openChat(ann, benId);
        assertThat(opened.status()).isEqualTo(201);
        var chat = opened.json();
        assertThat(chat.path("type").asString()).isEqualTo("dm");
        assertThat(chat.path("teamId").isNull()).isTrue();
        var id = chat.path("id").asString();

        assertThat(send(ann, id, "你好").status()).isEqualTo(201);

        var list = ben.get("/api/chats");
        assertThat(list.status()).isEqualTo(200);
        assertThat(list.json().size()).isEqualTo(1);
        assertThat(list.json().get(0).path("id").asString()).isEqualTo(id);
        assertThat(list.json().get(0).path("unreadCount").asLong()).isEqualTo(1);
        // 聊天不在任何团队的会话列表里
        assertThat(ben.get("/api/me").status()).isEqualTo(200);
    }

    @Test
    void openingTheSamePeopleReturnsTheSameChat() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var benId = me(ben);
        var cyId = me(cy);

        var first = openChat(ann, benId);
        var again = openChat(ann, benId);
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.json().path("id").asString()).isEqualTo(first.json().path("id").asString());
        // 对方来开，也是同一个
        var fromBen = openChat(ben, me(ann));
        assertThat(fromBen.json().path("id").asString()).isEqualTo(first.json().path("id").asString());

        var group = openChat(ann, benId, cyId);
        assertThat(group.status()).isEqualTo(201);
        assertThat(group.json().path("type").asString()).isEqualTo("group");
        var sameGroup = openChat(cy, benId, me(ann));
        assertThat(sameGroup.status()).isEqualTo(200);
        assertThat(sameGroup.json().path("id").asString()).isEqualTo(group.json().path("id").asString());
        assertThat(ann.get("/api/chats").json().size()).isEqualTo(2);
    }

    @Test
    void nonMemberGets404() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var spy = employee("Spy");
        var id = openChat(ann, me(ben)).json().path("id").asString();
        send(ann, id, "私密");

        assertThat(spy.get("/api/conversations/" + id + "/messages").status()).isEqualTo(404);
        assertThat(spy.get("/api/conversations/" + id).status()).isEqualTo(404);
        assertThat(send(spy, id, "偷看").status()).isEqualTo(404);
        assertThat(spy.post("/api/conversations/" + id + "/join", null).status()).isEqualTo(404);
        assertThat(spy.get("/api/chats").json().size()).isZero();
    }

    @Test
    void cannotChatWithInactiveOrUnknown() {
        var ann = employee("Ann");
        var gone = employee("Gone");
        var goneId = me(gone);
        disable(goneId);
        var outsider = UUID.randomUUID().toString();
        accounts.elsewhere("other-co", uniqueEmail("far"), "Far");
        var farId = jdbc.sql("SELECT u.id FROM users u JOIN companies c ON c.id = u.company_id WHERE c.code = 'other-co' "
            + "ORDER BY u.created_at DESC LIMIT 1").query(UUID.class).single().toString();

        for (var bad : List.of(goneId, outsider, farId)) {
            var res = openChat(ann, bad);
            assertThat(res.status()).as(bad).isEqualTo(400);
            assertThat(res.code()).isEqualTo("validation_failed");
            assertThat(res.json().path("fields").has("userIds")).isTrue();
        }
        // 好人和坏人混在一起也不行
        var ok = employee("Ok");
        assertThat(openChat(ann, me(ok), goneId).status()).isEqualTo(400);
        // 自己一个人不行
        assertThat(openChat(ann, me(ann)).status()).isEqualTo(400);
    }

    @Test
    void groupAddChecksCompanyNotTeam() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var drop = employee("Drop");
        var group = openChat(ann, me(ben), me(cy)).json().path("id").asString();

        var lonely = employee("Lonely");
        var added = ann.post("/api/conversations/" + group + "/members", Map.of("userIds", List.of(me(lonely))));
        assertThat(added.status()).isEqualTo(200);
        assertThat(added.json().path("memberIds").size()).isEqualTo(4);
        assertThat(lonely.get("/api/chats").json().size()).isEqualTo(1);

        var dropId = me(drop);
        disable(dropId);
        var bad = ann.post("/api/conversations/" + group + "/members", Map.of("userIds", List.of(dropId)));
        assertThat(bad.status()).isEqualTo(400);
        assertThat(bad.code()).isEqualTo("validation_failed");
    }

    @Test
    void inactiveRecipientBlocksDm() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var benId = me(ben);
        var dm = openChat(ann, benId).json().path("id").asString();
        var group = openChat(ann, benId, me(cy)).json().path("id").asString();
        var message = send(ann, dm, "还在吗").json().path("id").asString();

        disable(benId);

        var blocked = send(ann, dm, "你好？");
        assertThat(blocked.status()).isEqualTo(409);
        assertThat(blocked.code()).isEqualTo("recipient_inactive");
        assertThat(ann.patch("/api/messages/" + message, Map.of("body", "改一下")).code())
            .isEqualTo("recipient_inactive");
        assertThat(ann.post("/api/messages/" + message + "/reactions", Map.of("emoji", "👍")).code())
            .isEqualTo("recipient_inactive");
        // 小群照常
        assertThat(send(ann, group, "群里照常").status()).isEqualTo(201);
    }

    @Test
    void directoryFindsActiveColleagues() {
        var tag = UUID.randomUUID().toString().substring(0, 8);
        var seeker = employee("Seeker " + tag);
        var email = "zed-" + tag + "@example.test";
        accounts.employee(email, "Zhang " + tag);
        var goneId = accounts.employee("gone-" + tag + "@example.test", "Gone " + tag).toString();
        disable(goneId);

        var byName = seeker.get("/api/users?query=zhang%20" + tag);
        assertThat(byName.status()).isEqualTo(200);
        assertThat(byName.json().size()).isEqualTo(1);
        assertThat(byName.json().get(0).path("email").asString()).isEqualTo(email);
        assertThat(byName.json().get(0).has("avatarUrl")).isTrue();
        // 邮箱也能搜，不分大小写
        assertThat(seeker.get("/api/users?query=ZED-" + tag).json().size()).isEqualTo(1);
        // 停用的、自己都不在结果里
        assertThat(seeker.get("/api/users?query=" + tag).json().size()).isEqualTo(1);

        // 人多时 limit 封顶 50，默认 20
        for (int i = 0; i < 55; i++) {
            accounts.employee("many" + i + "-" + tag + "@example.test", "Many" + i + " " + tag);
        }
        assertThat(seeker.get("/api/users?query=many").json().size()).isGreaterThanOrEqualTo(20);
        assertThat(seeker.get("/api/users?query=" + tag + "&limit=100").json().size()).isEqualTo(50);
        assertThat(seeker.get("/api/users?query=" + tag).json().size()).isEqualTo(20);
        assertThat(client().get("/api/users?query=a").status()).isEqualTo(401);
    }

    @Test
    void usersByIdsResolvesChatPartners() {
        var ann = employee("Ann");
        var annId = me(ann);
        var ben = employee("Ben");
        var benId = me(ben);
        var colleague = employee("Colleague");
        var colleagueId = me(colleague);
        openChat(ann, benId);
        disable(benId);
        var strangerId = me(employee("Stranger"));
        disable(strangerId);
        accounts.elsewhere("other-co", uniqueEmail("far"), "Far");
        var farId = jdbc.sql("SELECT u.id FROM users u JOIN companies c ON c.id = u.company_id WHERE c.code = 'other-co' "
            + "ORDER BY u.created_at DESC LIMIT 1").query(UUID.class).single().toString();
        var unknown = UUID.randomUUID().toString();

        var res = ann.get("/api/users?ids=" + String.join(",", benId, colleagueId, strangerId, farId, unknown, annId));
        assertThat(res.status()).isEqualTo(200);
        var byId = new java.util.HashMap<String, tools.jackson.databind.JsonNode>();
        res.json().forEach(node -> byId.put(node.path("id").asString(), node));
        // 停用的私聊对象：查得到，active = false；在职同事和自己：active = true
        assertThat(byId.keySet()).containsExactlyInAnyOrder(benId, colleagueId, annId);
        assertThat(byId.get(benId).path("active").asBoolean()).isFalse();
        assertThat(byId.get(benId).path("displayName").asString()).isEqualTo("Ben");
        assertThat(byId.get(colleagueId).path("active").asBoolean()).isTrue();
        assertThat(byId.get(annId).path("active").asBoolean()).isTrue();

        // 按关键字找的结果也带 active
        assertThat(ann.get("/api/users?query=Colleague").json().get(0).path("active").asBoolean()).isTrue();

        // 超过 100 个、和 query 一起给：400
        var many = new java.util.ArrayList<String>();
        for (int i = 0; i < 101; i++) {
            many.add(UUID.randomUUID().toString());
        }
        var tooMany = ann.get("/api/users?ids=" + String.join(",", many));
        assertThat(tooMany.status()).isEqualTo(400);
        assertThat(tooMany.code()).isEqualTo("validation_failed");
        assertThat(tooMany.json().path("fields").path("ids").asString()).isEqualTo("too_many");
        assertThat(ann.get("/api/users?ids=" + benId + "&query=a").status()).isEqualTo(400);
        assertThat(client().get("/api/users?ids=" + benId).status()).isEqualTo(401);
    }

    @Test
    void chatAttachmentsWork() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var spy = employee("Spy");
        var id = openChat(ann, me(ben)).json().path("id").asString();

        var upload = ann.upload("/api/conversations/" + id + "/attachments", "note.txt", "text/plain",
            "hello".getBytes(StandardCharsets.UTF_8));
        assertThat(upload.status()).isEqualTo(201);
        var fileId = upload.json().path("id").asString();
        var sent = ann.post("/api/conversations/" + id + "/messages", Map.of("clientMsgId",
            UUID.randomUUID().toString(), "body", "文件", "attachmentIds", List.of(fileId)));
        assertThat(sent.status()).isEqualTo(201);

        var download = ben.download("/api/files/" + fileId);
        assertThat(download.statusCode()).isEqualTo(200);
        assertThat(new String(download.body(), StandardCharsets.UTF_8)).isEqualTo("hello");
        assertThat(spy.download("/api/files/" + fileId).statusCode()).isEqualTo(404);
        assertThat(spy.upload("/api/conversations/" + id + "/attachments", "x.txt", "text/plain",
            "hi".getBytes(StandardCharsets.UTF_8)).status()).isEqualTo(404);
        var teamOfRow = jdbc.sql("SELECT team_id FROM attachments WHERE id = :id").param("id", UUID.fromString(fileId))
            .query(UUID.class).optional();
        assertThat(teamOfRow).isEmpty();
    }

    private static void subscribeAt(ApiClient client, String endpoint) throws Exception {
        var generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        var key = (ECPublicKey) generator.generateKeyPair().getPublic();
        var raw = new byte[65];
        raw[0] = 4;
        var x = key.getW().getAffineX().toByteArray();
        var y = key.getW().getAffineY().toByteArray();
        System.arraycopy(x, Math.max(0, x.length - 32), raw, 1 + 32 - Math.min(32, x.length), Math.min(32, x.length));
        System.arraycopy(y, Math.max(0, y.length - 32), raw, 33 + 32 - Math.min(32, y.length), Math.min(32, y.length));
        var encoder = Base64.getUrlEncoder().withoutPadding();
        var res = client.post("/api/notifications/subscriptions", Map.of("endpoint", endpoint,
            "keys", Map.of("p256dh", encoder.encodeToString(raw), "auth", encoder.encodeToString(new byte[16]))));
        assertThat(res.status()).as(res.body()).isEqualTo(204);
    }

    @Test
    void chatPushLinksToChat() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var id = openChat(ann, me(ben)).json().path("id").asString();
        var endpoint = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        subscribeAt(ben, endpoint);

        send(ann, id, "来自私聊");
        var sent = pushes.await(endpoint, 1);
        assertThat(sent.get(0).payload().path("url").asString()).isEqualTo("/chat/c/" + id);
    }
}
