package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** 群组的群主和管理员：踢人、设管理员、转让、锁定、解散。不是群成员一律 404，是成员但身份不够 403。 */
class GroupRolesTests extends IntegrationTest {

    @Autowired
    private JdbcClient jdbc;

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    /** owner 建群，others 一起进来 */
    private static String group(ApiClient owner, ApiClient... others) {
        var body = new HashMap<String, Object>();
        body.put("name", "项目");
        body.put("userIds", java.util.Arrays.stream(others).map(GroupRolesTests::me).toList());
        var res = owner.post("/api/chats/groups", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static JsonNode conversation(ApiClient client, String id) {
        return client.get("/api/conversations/" + id).json();
    }

    private static JsonNode lastLine(ApiClient client, String id) {
        var history = client.get("/api/conversations/" + id + "/messages").json().path("messages");
        return history.get(history.size() - 1).path("systemEvent");
    }

    private static List<String> ids(JsonNode array) {
        var list = new java.util.ArrayList<String>();
        array.forEach(node -> list.add(node.asString()));
        return list;
    }

    @Test
    void creatorIsTheOwner() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var id = group(ann, ben);
        var c = conversation(ben, id);
        assertThat(c.path("ownerId").asString()).isEqualTo(me(ann));
        assertThat(c.path("adminIds").size()).isZero();
        assertThat(c.path("managePolicy").asString()).isEqualTo("everyone");

        // 「新聊天」开的小群也有群主；私聊没有
        var opened = ann.post("/api/chats", Map.of("userIds", List.of(me(ben), me(cy)))).json();
        assertThat(opened.path("ownerId").asString()).isEqualTo(me(ann));
        var dm = ann.post("/api/chats", Map.of("userIds", List.of(me(ben)))).json();
        assertThat(dm.path("ownerId").isNull()).isTrue();
    }

    @Test
    void ownerAndAdminsRemoveMembers() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var dee = employee("Dee");
        var id = group(ann, ben, cy, dee);
        var benId = me(ben);
        var cyId = me(cy);
        var deeId = me(dee);

        // 普通成员不能踢人
        assertThat(ben.delete("/api/conversations/" + id + "/members/" + cyId).status()).isEqualTo(403);
        // 只有群主能设管理员
        assertThat(ben.put("/api/chats/" + id + "/admins/" + benId, null).status()).isEqualTo(403);
        var made = ann.put("/api/chats/" + id + "/admins/" + benId, null);
        assertThat(made.status()).as(made.body()).isEqualTo(200);
        assertThat(ids(made.json().path("adminIds"))).containsExactly(benId);
        assertThat(lastLine(ann, id).path("type").asString()).isEqualTo("group_admin_added");
        assertThat(lastLine(ann, id).path("userId").asString()).isEqualTo(benId);

        try (var deeSocket = StompTestClient.connect(port, dee)) {
            // 管理员能踢普通成员
            assertThat(ben.delete("/api/conversations/" + id + "/members/" + deeId).status()).isEqualTo(204);
            assertThat(deeSocket.withinOneSecond("conversation.removed")).isNotNull();
        }
        assertThat(dee.get("/api/conversations/" + id).status()).isEqualTo(404);
        var line = lastLine(ann, id);
        assertThat(line.path("type").asString()).isEqualTo("group_member_removed");
        assertThat(line.path("userId").asString()).isEqualTo(deeId);

        // 管理员不能踢群主，也不能踢别的管理员
        assertThat(ben.delete("/api/conversations/" + id + "/members/" + me(ann)).status()).isEqualTo(403);
        ann.put("/api/chats/" + id + "/admins/" + cyId, null);
        assertThat(ben.delete("/api/conversations/" + id + "/members/" + cyId).status()).isEqualTo(403);
        // 群主能踢管理员，踢了管理员身份也没了
        assertThat(ann.delete("/api/conversations/" + id + "/members/" + cyId).status()).isEqualTo(204);
        assertThat(ids(conversation(ann, id).path("adminIds"))).containsExactly(benId);
        // 取消管理员以后又只是普通成员
        assertThat(ann.delete("/api/chats/" + id + "/admins/" + benId).status()).isEqualTo(200);
        assertThat(lastLine(ann, id).path("type").asString()).isEqualTo("group_admin_removed");
        assertThat(ben.delete("/api/conversations/" + id + "/members/" + me(ann)).status()).isEqualTo(403);
    }

    @Test
    void adminTargetsMustBeInTheGroup() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var id = group(ann, ben);
        assertThat(ann.put("/api/chats/" + id + "/admins/" + me(cy), null).code()).isEqualTo("not_group_member");
        assertThat(ann.put("/api/chats/" + id + "/admins/" + me(ann), null).code()).isEqualTo("is_owner");
        assertThat(ann.put("/api/chats/" + id + "/owner", Map.of("userId", me(cy))).code())
            .isEqualTo("not_group_member");
    }

    @Test
    void ownerTransfersAndBecomesAnAdmin() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var id = group(ann, ben);
        var benId = me(ben);

        assertThat(ben.put("/api/chats/" + id + "/owner", Map.of("userId", benId)).status()).isEqualTo(403);
        try (var benSocket = StompTestClient.connect(port, ben)) {
            var moved = ann.put("/api/chats/" + id + "/owner", Map.of("userId", benId));
            assertThat(moved.status()).as(moved.body()).isEqualTo(200);
            var pushed = benSocket.withinOneSecond("conversation.group");
            assertThat(pushed).isNotNull();
            assertThat(pushed.path("data").path("ownerId").asString()).isEqualTo(benId);
        }
        var c = conversation(ann, id);
        assertThat(c.path("ownerId").asString()).isEqualTo(benId);
        assertThat(ids(c.path("adminIds"))).containsExactly(me(ann));
        assertThat(lastLine(ann, id).path("type").asString()).isEqualTo("group_owner_changed");
        // 原群主现在不能解散了
        assertThat(ann.delete("/api/chats/" + id).status()).isEqualTo(403);
    }

    @Test
    void ownerLeavingHandsTheGroupToAnAdminFirst() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var id = group(ann, ben, cy);
        var cyId = me(cy);
        ann.put("/api/chats/" + id + "/admins/" + cyId, null);

        assertThat(ann.post("/api/conversations/" + id + "/leave", null).status()).isEqualTo(204);
        var c = conversation(ben, id);
        assertThat(c.path("ownerId").asString()).isEqualTo(cyId);
        assertThat(c.path("adminIds").size()).isZero();
        var line = lastLine(ben, id);
        assertThat(line.path("type").asString()).isEqualTo("group_owner_changed");
        assertThat(line.path("userId").asString()).isEqualTo(cyId);

        // 没有管理员：给最早进群的人
        cy.post("/api/conversations/" + id + "/leave", null);
        assertThat(conversation(ben, id).path("ownerId").asString()).isEqualTo(me(ben));
    }

    @Test
    void lockedGroupsOnlyLetOwnerAndAdminsEdit() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var id = group(ann, ben);

        assertThat(ben.patch("/api/chats/" + id, Map.of("managePolicy", "admins")).status()).isEqualTo(403);
        assertThat(ann.patch("/api/chats/" + id, Map.of("managePolicy", "nobody")).status()).isEqualTo(400);
        var locked = ann.patch("/api/chats/" + id, Map.of("managePolicy", "admins"));
        assertThat(locked.status()).as(locked.body()).isEqualTo(200);
        assertThat(locked.json().path("managePolicy").asString()).isEqualTo("admins");
        assertThat(lastLine(ann, id).path("type").asString()).isEqualTo("group_locked");

        assertThat(ben.put("/api/chats/" + id + "/name", Map.of("name", "改名")).status()).isEqualTo(403);
        assertThat(ben.post("/api/conversations/" + id + "/members", Map.of("userIds", List.of(me(cy)))).status())
            .isEqualTo(403);
        assertThat(ben.delete("/api/chats/" + id + "/icon").status()).isEqualTo(403);
        // 发消息、退群不受影响
        assertThat(ben.post("/api/conversations/" + id + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "你好")).status()).isEqualTo(201);

        // 管理员能改
        ann.put("/api/chats/" + id + "/admins/" + me(ben), null);
        assertThat(ben.put("/api/chats/" + id + "/name", Map.of("name", "改名")).status()).isEqualTo(200);
        assertThat(ben.patch("/api/chats/" + id, Map.of("managePolicy", "everyone")).status()).isEqualTo(200);
        assertThat(lastLine(ann, id).path("type").asString()).isEqualTo("group_unlocked");
    }

    @Test
    void ownerDissolvesTheGroupWithItsFiles() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var id = group(ann, ben);
        var upload = ben.upload("/api/conversations/" + id + "/attachments", "note.txt", "text/plain",
            "hello".getBytes(StandardCharsets.UTF_8));
        var fileId = upload.json().path("id").asString();
        ben.post("/api/conversations/" + id + "/messages", Map.of("clientMsgId", UUID.randomUUID().toString(),
            "body", "文件", "attachmentIds", List.of(fileId)));

        assertThat(ben.delete("/api/chats/" + id).status()).isEqualTo(403);
        try (var benSocket = StompTestClient.connect(port, ben)) {
            assertThat(ann.delete("/api/chats/" + id).status()).isEqualTo(204);
            assertThat(benSocket.withinOneSecond("conversation.removed")).isNotNull();
        }
        assertThat(ann.get("/api/conversations/" + id).status()).isEqualTo(404);
        assertThat(ben.get("/api/chats").json().size()).isZero();
        assertThat(ben.download("/api/files/" + fileId).statusCode()).isEqualTo(404);
        var left = jdbc.sql("SELECT count(*) FROM messages WHERE conversation_id = :c")
            .param("c", UUID.fromString(id)).query(Long.class).single();
        assertThat(left).isZero();
    }

    @Test
    void outsidersGet404AndOtherConversationsAreNotGroups() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var spy = employee("Spy");
        var id = group(ann, ben);
        var spyId = me(spy);
        assertThat(spy.delete("/api/chats/" + id).status()).isEqualTo(404);
        assertThat(spy.patch("/api/chats/" + id, Map.of("managePolicy", "admins")).status()).isEqualTo(404);
        assertThat(spy.put("/api/chats/" + id + "/owner", Map.of("userId", spyId)).status()).isEqualTo(404);
        assertThat(spy.put("/api/chats/" + id + "/admins/" + spyId, null).status()).isEqualTo(404);
        assertThat(spy.delete("/api/conversations/" + id + "/members/" + me(ben)).status()).isEqualTo(404);

        var dm = ann.post("/api/chats", Map.of("userIds", List.of(me(ben)))).json().path("id").asString();
        assertThat(ann.delete("/api/chats/" + dm).code()).isEqualTo("not_a_group");
        assertThat(ann.put("/api/chats/" + dm + "/owner", Map.of("userId", me(ben))).code()).isEqualTo("not_a_group");
        assertThat(spy.delete("/api/chats/" + dm).status()).isEqualTo(404);
    }

    @Test
    void groupsHoldAtMost200People() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cy = employee("Cy");
        var id = group(ann, ben);
        // 直接往库里塞到 200 人（现在 2 人），再拉一个就满了
        var conversationId = UUID.fromString(id);
        for (int i = 0; i < 198; i++) {
            var userId = accounts.employee(uniqueEmail("Filler"), "Filler");
            jdbc.sql("INSERT INTO conversation_members (conversation_id, user_id) VALUES (:c, :u)")
                .param("c", conversationId).param("u", userId).update();
        }
        var full = ann.post("/api/conversations/" + id + "/members", Map.of("userIds", List.of(me(cy))));
        assertThat(full.code()).isEqualTo("group_full");
    }
}
