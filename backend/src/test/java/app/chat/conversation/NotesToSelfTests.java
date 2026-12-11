package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** 「我的笔记」：跟自己聊天，每人一个，只有自己看得到（V53）。 */
class NotesToSelfTests extends IntegrationTest {

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    private static ApiClient.Response openSelf(ApiClient client) {
        return client.post("/api/chats/self", null);
    }

    private static ApiClient.Response send(ApiClient client, String conversationId, String body) {
        return client.post("/api/conversations/" + conversationId + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", body));
    }

    @Test
    void oneNotesChatPerPerson() {
        var ann = employee("Ann");
        var first = openSelf(ann);
        assertThat(first.status()).isEqualTo(201);
        var chat = first.json();
        assertThat(chat.path("type").asString()).isEqualTo("self");
        assertThat(chat.path("teamId").isNull()).isTrue();
        assertThat(chat.path("name").isNull()).isTrue();
        assertThat(chat.path("memberIds").size()).isEqualTo(1);
        assertThat(chat.path("memberIds").get(0).asString()).isEqualTo(me(ann));

        var again = openSelf(ann);
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.json().path("id").asString()).isEqualTo(chat.path("id").asString());

        // 别人的「我的笔记」是另一个
        var ben = employee("Ben");
        assertThat(openSelf(ben).json().path("id").asString()).isNotEqualTo(chat.path("id").asString());
    }

    @Test
    void myOwnNotesAreNeverUnread() {
        var ann = employee("Ann");
        var id = openSelf(ann).json().path("id").asString();
        assertThat(send(ann, id, "买牛奶").status()).isEqualTo(201);

        var list = ann.get("/api/chats").json();
        assertThat(list.size()).isEqualTo(1);
        assertThat(list.get(0).path("type").asString()).isEqualTo("self");
        assertThat(list.get(0).path("unreadCount").asLong()).isZero();
        assertThat(list.get(0).path("lastMessage").path("text").asString()).isEqualTo("买牛奶");
    }

    @Test
    void othersGet404() {
        var ann = employee("Ann");
        var spy = employee("Spy");
        var id = openSelf(ann).json().path("id").asString();
        send(ann, id, "密码提示");

        assertThat(spy.get("/api/conversations/" + id).status()).isEqualTo(404);
        assertThat(spy.get("/api/conversations/" + id + "/messages").status()).isEqualTo(404);
        assertThat(send(spy, id, "偷看").status()).isEqualTo(404);
        assertThat(spy.get("/api/chats").json().size()).isZero();
    }

    @Test
    void cannotAddPeopleLeaveOrCall() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var id = openSelf(ann).json().path("id").asString();

        var add = ann.post("/api/conversations/" + id + "/members", Map.of("userIds", List.of(me(ben))));
        assertThat(add.status()).isEqualTo(409);
        assertThat(ann.post("/api/conversations/" + id + "/leave", null).status()).isEqualTo(409);
        assertThat(ann.put("/api/chats/" + id + "/name", Map.of("name", "笔记")).status()).isIn(400, 409);
        var call = ann.post("/api/conversations/" + id + "/calls", Map.of("kind", "voice"));
        assertThat(call.status()).isIn(409, 503);
    }

    @Test
    void removedNotesComeBackWhenOpenedAgain() {
        var ann = employee("Ann");
        var id = openSelf(ann).json().path("id").asString();
        var seq = send(ann, id, "旧笔记").json().path("seq").asLong();
        // 不是群：「解散」不了
        assertThat(ann.delete("/api/chats/" + id).status()).isEqualTo(400);
        assertThat(ann.post("/api/conversations/" + id + "/remove", Map.of("upToSeq", seq)).status()).isEqualTo(204);
        assertThat(ann.get("/api/chats").json().size()).isZero();

        var reopened = openSelf(ann);
        assertThat(reopened.status()).isEqualTo(200);
        assertThat(reopened.json().path("id").asString()).isEqualTo(id);
        assertThat(ann.get("/api/chats").json().size()).isEqualTo(1);
    }
}
