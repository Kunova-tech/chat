package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** 通话记录消息：通话结束后由 call 模块写进会话，未接来电只对没接到的人算未读 */
class CallRecordFlowTests extends IntegrationTest {

    @Autowired
    private CallRecords callRecords;

    @Autowired
    private JdbcClient jdbc;

    record Dm(ApiClient a, String aId, ApiClient b, String bId, String conversationId) {
    }

    private Dm dm() {
        var a = signedUp(uniqueEmail("caller"), "Caller");
        var b = signedUp(uniqueEmail("callee"), "Callee");
        var bId = idOf(b);
        var conversation = a.post("/api/chats", Map.of("userIds", List.of(bId))).json().path("id").asString();
        return new Dm(a, idOf(a), b, bId, conversation);
    }

    private UUID record(Dm d, boolean answered, String endReason, int seconds, Set<UUID> missed) {
        return callRecords.record(new CallRecords.CallRecord(UUID.fromString(d.conversationId()), UUID.randomUUID(),
            UUID.fromString(d.aId()), "voice", answered, endReason, seconds, 2, missed));
    }

    private static long unread(ApiClient client, String conversationId) {
        return client.get("/api/conversations/" + conversationId).json().path("unreadCount").asLong();
    }

    private static JsonNode lastMessage(ApiClient client, String conversationId) {
        var messages = client.get("/api/conversations/" + conversationId + "/messages").json().path("messages");
        return messages.get(messages.size() - 1);
    }

    @Test
    void missedDmCallIsUnreadOnlyForCallee() {
        var d = dm();
        record(d, false, "missed", 0, Set.of(UUID.fromString(d.bId())));

        assertThat(unread(d.b(), d.conversationId())).isEqualTo(1);
        assertThat(unread(d.a(), d.conversationId())).isZero();
        for (var client : List.of(d.a(), d.b())) {
            var message = lastMessage(client, d.conversationId());
            assertThat(message.path("call").path("kind").asString()).isEqualTo("voice");
            assertThat(message.path("call").path("answered").asBoolean()).isFalse();
            assertThat(message.path("call").path("endReason").asString()).isEqualTo("missed");
            assertThat(message.path("body").asString()).isEmpty();
            assertThat(message.path("senderId").asString()).isEqualTo(d.aId());
        }
    }

    /** 通话中对方发的消息（包括 @ 主叫的）在通话记录写进来以后，对主叫还是未读 */
    @Test
    void messagesDuringCallStayUnreadForCaller() {
        var d = dm();
        var res = d.b().post("/api/conversations/" + d.conversationId() + "/messages", Map.of("body", "@Caller 信号不好",
            "mentionIds", List.of(d.aId()), "clientMsgId", UUID.randomUUID().toString()));
        assertThat(res.status()).isEqualTo(201);
        assertThat(unread(d.a(), d.conversationId())).isEqualTo(1);

        record(d, true, "completed", 120, Set.of());

        var view = d.a().get("/api/conversations/" + d.conversationId()).json();
        assertThat(view.path("unreadCount").asLong()).isEqualTo(1);
        assertThat(view.path("mentionCount").asLong()).isEqualTo(1);
        assertThat(unread(d.b(), d.conversationId())).isZero();
    }

    @Test
    void answeredCallIsNotUnread() {
        var d = dm();
        record(d, true, "completed", 75, Set.of());

        assertThat(unread(d.b(), d.conversationId())).isZero();
        assertThat(unread(d.a(), d.conversationId())).isZero();
        assertThat(lastMessage(d.b(), d.conversationId()).path("call").path("durationSeconds").asInt()).isEqualTo(75);
    }

    @Test
    void callRecordGoesOutAsMessageCreated() throws Exception {
        var d = dm();
        try (var socket = StompTestClient.connect(port, d.b())) {
            record(d, true, "completed", 42, Set.of());
            var event = socket.await("message.created");
            assertThat(event.path("data").path("call").path("durationSeconds").asInt()).isEqualTo(42);
        }
    }

    @Test
    void callRecordCannotBeEditedOrDeleted() {
        var d = dm();
        var id = record(d, false, "missed", 0, Set.of(UUID.fromString(d.bId())));

        var edited = d.a().patch("/api/messages/" + id, Map.of("body", "改一下"));
        assertThat(edited.status()).isEqualTo(400);
        assertThat(edited.code()).isEqualTo("call_record_readonly");
        var deleted = d.a().delete("/api/messages/" + id);
        assertThat(deleted.status()).isEqualTo(400);
        assertThat(deleted.code()).isEqualTo("call_record_readonly");
        var reacted = d.b().post("/api/messages/" + id + "/reactions", Map.of("emoji", "👍"));
        assertThat(reacted.status()).isEqualTo(400);
        assertThat(reacted.code()).isEqualTo("call_record_readonly");
    }

    /** 小群里同时有普通消息、改名的系统消息和未接来电：每个人的未读数各算各的 */
    @Test
    void groupWithRenameAndMissedCallCountsUnreadPerPerson() {
        var a = signedUp(uniqueEmail("caller"), "Caller");
        var b = signedUp(uniqueEmail("missed"), "Missed");
        var c = signedUp(uniqueEmail("declined"), "Declined");
        var aId = idOf(a);
        var bId = idOf(b);
        var cId = idOf(c);
        var group = a.post("/api/chats", Map.of("userIds", List.of(bId, cId))).json().path("id").asString();

        var sent = c.post("/api/conversations/" + group + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "大家好"));
        assertThat(sent.status()).as(sent.body()).isIn(200, 201);
        var renamed = c.put("/api/chats/" + group + "/name", Map.of("name", "项目组"));
        assertThat(renamed.status()).as(renamed.body()).isEqualTo(200);
        // 改名的系统消息不算未读：a、b 只有 c 那条普通消息
        assertThat(unread(a, group)).isEqualTo(1);
        assertThat(unread(b, group)).isEqualTo(1);
        assertThat(unread(c, group)).isZero();
        // c 拒接了，只有 b 算没接到
        callRecords.record(new CallRecords.CallRecord(UUID.fromString(group), UUID.randomUUID(), UUID.fromString(aId),
            "voice", false, "missed", 0, 1, Set.of(UUID.fromString(bId))));

        // 通话记录不替打电话的人标已读：c 那条普通消息对 a 还是未读
        assertThat(unread(a, group)).isEqualTo(1);
        assertThat(unread(b, group)).isEqualTo(2);
        assertThat(unread(c, group)).isZero();
        for (var client : List.of(a, b, c)) {
            assertThat(client.get("/api/conversations/" + group).json().path("mentionCount").asLong()).isZero();
        }

        var messages = b.get("/api/conversations/" + group + "/messages").json().path("messages");
        var rename = messages.get(messages.size() - 2);
        var call = messages.get(messages.size() - 1);
        assertThat(rename.path("systemEvent").path("type").asString()).isEqualTo("renamed");
        assertThat(rename.path("call").isNull()).isTrue();
        assertThat(call.path("call").path("endReason").asString()).isEqualTo("missed");
        assertThat(call.path("systemEvent").isNull()).isTrue();
    }

    @Test
    void callRecordNotInSearch() {
        var d = dm();
        var id = record(d, true, "completed", 5, Set.of());
        // 就算这条消息有字，搜索也不返回通话记录
        jdbc.sql("UPDATE messages SET body = 'callneedle' WHERE id = :id").param("id", id).update();

        var found = d.a().get("/api/search?q=" + URLEncoder.encode("callneedle", StandardCharsets.UTF_8));
        assertThat(found.status()).isEqualTo(200);
        assertThat(found.body()).doesNotContain("callneedle");
    }
}
