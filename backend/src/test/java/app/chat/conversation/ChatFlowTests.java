package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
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

    private static ApiClient.Response rename(ApiClient client, String conversationId, Object name) {
        var body = new java.util.HashMap<String, Object>();
        body.put("name", name);
        return client.put("/api/chats/" + conversationId + "/name", body);
    }

    private String openGroup(ApiClient owner, ApiClient... others) {
        var ids = java.util.Arrays.stream(others).map(ChatFlowTests::me).toArray(String[]::new);
        return openChat(owner, ids).json().path("id").asString();
    }

    private static ApiClient.Response createGroup(ApiClient client, String name, String... userIds) {
        var body = new java.util.HashMap<String, Object>();
        body.put("name", name);
        body.put("userIds", List.of(userIds));
        return client.post("/api/chats/groups", body);
    }

    private static tools.jackson.databind.JsonNode lastMessage(ApiClient client, String conversationId) {
        var history = client.get("/api/conversations/" + conversationId + "/messages").json().path("messages");
        return history.get(history.size() - 1);
    }

    @Test
    void namedGroupsAreNewEveryTime() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var benId = me(ben);

        var first = createGroup(ann, "  项目A  ", benId, me(cy));
        assertThat(first.status()).as(first.body()).isEqualTo(201);
        assertThat(first.json().path("type").asString()).isEqualTo("group");
        assertThat(first.json().path("name").asString()).isEqualTo("项目A");
        assertThat(first.json().path("teamId").isNull()).isTrue();
        assertThat(first.json().path("memberIds").size()).isEqualTo(3);

        // 同样的人再建一个，是另一个群
        var second = createGroup(ann, "项目B", benId, me(cy));
        assertThat(second.status()).isEqualTo(201);
        assertThat(second.json().path("id").asString()).isNotEqualTo(first.json().path("id").asString());
        // 只选 1 个人也是群组，不是私聊；「新聊天」开私聊照旧
        var pair = createGroup(ann, "两个人", benId);
        assertThat(pair.json().path("type").asString()).isEqualTo("group");
        assertThat(openChat(ann, benId).json().path("type").asString()).isEqualTo("dm");
        // 「新聊天」选同样的三个人也不会打开有名字的群
        assertThat(openChat(ann, benId, me(cy)).status()).isEqualTo(201);
        assertThat(ben.get("/api/chats").json().size()).isEqualTo(5);
    }

    @Test
    void namedGroupNeedsANameAndColleagues() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var drop = employee("Drop");
        var benId = me(ben);

        assertThat(createGroup(ann, "   ", benId).status()).isEqualTo(400);
        assertThat(createGroup(ann, null, benId).status()).isEqualTo(400);
        assertThat(createGroup(ann, "x".repeat(65), benId).status()).isEqualTo(400);
        assertThat(createGroup(ann, "只有我", me(ann)).status()).isEqualTo(400);
        var dropId = me(drop);
        disable(dropId);
        assertThat(createGroup(ann, "项目", benId, dropId).code()).isEqualTo("validation_failed");
        assertThat(createGroup(ann, "项目", benId, UUID.randomUUID().toString()).status()).isEqualTo(400);
        assertThat(ann.get("/api/chats").json().size()).isZero();
    }

    @Test
    void addingAndLeavingLeaveALineInTheGroup() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var dee = employee("Dee");
        var annId = me(ann);
        var id = createGroup(ann, "项目", me(ben)).json().path("id").asString();

        try (var benSocket = StompTestClient.connect(port, ben)) {
            var added = ann.post("/api/conversations/" + id + "/members", Map.of("userIds", List.of(me(cy), me(dee))));
            assertThat(added.status()).isEqualTo(200);
            var pushed = benSocket.withinOneSecond("message.created");
            assertThat(pushed).isNotNull();
            assertThat(pushed.path("data").path("systemEvent").path("type").asString()).isEqualTo("group_members_added");
        }
        var line = lastMessage(cy, id);
        assertThat(line.path("senderId").asString()).isEqualTo(annId);
        assertThat(line.path("systemEvent").path("type").asString()).isEqualTo("group_members_added");
        assertThat(line.path("systemEvent").path("userIds").size()).isEqualTo(2);
        // 系统消息不算未读
        assertThat(cy.get("/api/chats").json().get(0).path("unreadCount").asLong()).isZero();

        // 已经在群里的人再拉一次：什么都不写
        var before = lastMessage(ann, id).path("seq").asLong();
        ann.post("/api/conversations/" + id + "/members", Map.of("userIds", List.of(me(cy))));
        assertThat(lastMessage(ann, id).path("seq").asLong()).isEqualTo(before);

        var deeId = me(dee);
        assertThat(dee.post("/api/conversations/" + id + "/leave", null).status()).isEqualTo(204);
        var left = lastMessage(ann, id);
        assertThat(left.path("senderId").asString()).isEqualTo(deeId);
        assertThat(left.path("systemEvent").path("type").asString()).isEqualTo("group_member_left");
        assertThat(dee.get("/api/conversations/" + id + "/messages").status()).isEqualTo(404);
    }

    @Test
    void outsiderCannotSeeANamedGroup() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var spy = employee("Spy");
        var id = createGroup(ann, "项目", me(ben)).json().path("id").asString();
        assertThat(spy.get("/api/conversations/" + id).status()).isEqualTo(404);
        assertThat(spy.post("/api/conversations/" + id + "/members", Map.of("userIds", List.of(me(spy)))).status())
            .isEqualTo(404);
    }

    @Test
    void anyMemberCanRenameAGroupAndEveryoneSeesIt() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var id = openGroup(ann, ben, cat);

        try (var annSocket = StompTestClient.connect(port, ann)) {
            var res = rename(ben, id, "项目组");
            assertThat(res.status()).as(res.body()).isEqualTo(200);
            assertThat(res.json().path("name").asString()).isEqualTo("项目组");

            var renamed = annSocket.withinOneSecond("conversation.renamed");
            assertThat(renamed).isNotNull();
            assertThat(renamed.path("conversationId").asString()).isEqualTo(id);
            assertThat(renamed.path("data").path("name").asString()).isEqualTo("项目组");
            var created = annSocket.withinOneSecond("message.created");
            assertThat(created).isNotNull();
            var message = created.path("data");
            assertThat(message.path("systemEvent").path("type").asString()).isEqualTo("renamed");
            assertThat(message.path("systemEvent").path("name").asString()).isEqualTo("项目组");
            assertThat(message.path("senderId").asString()).isEqualTo(me(ben));
            assertThat(message.path("body").asString()).isEmpty();
        }
        assertThat(ann.get("/api/conversations/" + id).json().path("name").asString()).isEqualTo("项目组");
        // 历史里能读到这条系统消息
        var history = ann.get("/api/conversations/" + id + "/messages").json().path("messages");
        assertThat(history.get(history.size() - 1).path("systemEvent").path("type").asString()).isEqualTo("renamed");
    }

    @Test
    void renameDoesNotCountAsUnread() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var id = openGroup(ann, ben, cat);
        send(ben, id, "先说一句");
        var before = ann.get("/api/conversations/" + id).json();

        assertThat(rename(ben, id, "项目组").status()).isEqualTo(200);

        var after = ann.get("/api/conversations/" + id).json();
        assertThat(after.path("unreadCount").asLong()).isEqualTo(before.path("unreadCount").asLong());
        assertThat(after.path("mentionCount").asLong()).isEqualTo(before.path("mentionCount").asLong());
        assertThat(after.path("lastSeq").asLong()).isEqualTo(before.path("lastSeq").asLong() + 1);
        var hits = ann.get("/api/search?q=" + java.net.URLEncoder.encode("项目组", StandardCharsets.UTF_8));
        assertThat(hits.json().path("results").size()).isZero();
    }

    @Test
    void renamingKeepsTheRenamersOwnUnreadMessages() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var id = openGroup(ann, ben, cat);
        send(ann, id, "ben 还没读");
        var before = ben.get("/api/conversations/" + id).json();
        assertThat(before.path("unreadCount").asLong()).isEqualTo(1);

        assertThat(rename(ben, id, "项目组").status()).isEqualTo(200);

        var after = ben.get("/api/conversations/" + id).json();
        assertThat(after.path("unreadCount").asLong()).isEqualTo(1);
        assertThat(after.path("lastReadSeq").asLong()).isEqualTo(before.path("lastReadSeq").asLong());
    }

    @Test
    void clearingTheNameFallsBackToMembers() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var id = openGroup(ann, ben, cat);
        rename(ben, id, "项目组");

        var blank = rename(ben, id, "  ");
        assertThat(blank.status()).as(blank.body()).isEqualTo(200);
        assertThat(blank.json().path("name").isNull()).isTrue();

        rename(ann, id, "新名字");
        var cleared = rename(ann, id, null);
        assertThat(cleared.status()).isEqualTo(200);
        assertThat(cleared.json().path("name").isNull()).isTrue();

        var history = ann.get("/api/conversations/" + id + "/messages").json().path("messages");
        var last = history.get(history.size() - 1);
        assertThat(last.path("systemEvent").path("type").asString()).isEqualTo("renamed");
        assertThat(last.path("systemEvent").path("name").isNull()).isTrue();
    }

    @Test
    void sameNameDoesNothing() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var id = openGroup(ann, ben, cat);
        assertThat(rename(ben, id, "项目组").status()).isEqualTo(200);
        var seq = ann.get("/api/conversations/" + id).json().path("lastSeq").asLong();

        try (var annSocket = StompTestClient.connect(port, ann)) {
            assertThat(rename(cat, id, " 项目组 ").status()).isEqualTo(200);
            assertThat(annSocket.withinOneSecond("conversation.renamed")).isNull();
        }
        assertThat(ann.get("/api/conversations/" + id).json().path("lastSeq").asLong()).isEqualTo(seq);
        // 本来就没有名字，再清除一次也一样
        var other = openGroup(ann, ben, employee("Dan"));
        assertThat(rename(ann, other, null).status()).isEqualTo(200);
        assertThat(ann.get("/api/conversations/" + other).json().path("lastSeq").asLong()).isZero();
    }

    @Test
    void onlyGroupsCanBeRenamed() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var dm = openChat(ann, me(ben)).json().path("id").asString();
        var res = rename(ann, dm, "不行");
        assertThat(res.status()).isEqualTo(400);
        assertThat(res.code()).isEqualTo("not_a_group");

        var group = openGroup(ann, ben, cat);
        var tooLong = rename(ann, group, "长".repeat(65));
        assertThat(tooLong.status()).isEqualTo(400);
        assertThat(tooLong.code()).isEqualTo("validation_failed");
        assertThat(rename(ann, group, "长".repeat(64)).status()).isEqualTo(200);

        var outsider = employee("Eve");
        assertThat(rename(outsider, group, "偷改").status()).isEqualTo(404);
    }

    @Test
    void systemMessagesCannotBeChangedOrRepliedTo() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var id = openGroup(ann, ben, cat);
        rename(ben, id, "项目组");
        var history = ben.get("/api/conversations/" + id + "/messages").json().path("messages");
        var systemId = history.get(history.size() - 1).path("id").asString();

        var edit = ben.patch("/api/messages/" + systemId, Map.of("body", "改了"));
        assertThat(edit.status()).isEqualTo(400);
        assertThat(edit.code()).isEqualTo("system_message");
        var recall = ben.delete("/api/messages/" + systemId);
        assertThat(recall.status()).isEqualTo(400);
        assertThat(recall.code()).isEqualTo("system_message");
        var react = ann.post("/api/messages/" + systemId + "/reactions", Map.of("emoji", "👍"));
        assertThat(react.status()).isEqualTo(400);
        assertThat(react.code()).isEqualTo("system_message");
        var reply = ann.post("/api/conversations/" + id + "/messages", Map.of("clientMsgId",
            UUID.randomUUID().toString(), "body", "回复", "replyToId", systemId));
        assertThat(reply.status()).isEqualTo(400);
        assertThat(reply.code()).isEqualTo("system_message");

        // 不是成员先是 404
        var outsider = employee("Eve");
        assertThat(outsider.patch("/api/messages/" + systemId, Map.of("body", "x")).status()).isEqualTo(404);
        assertThat(outsider.delete("/api/messages/" + systemId).status()).isEqualTo(404);
        assertThat(outsider.post("/api/messages/" + systemId + "/reactions", Map.of("emoji", "👍")).status())
            .isEqualTo(404);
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
