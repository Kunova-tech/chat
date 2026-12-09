package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 会话列表每行下面的一句预览（lastMessage）：最后一条自己看得到的消息 */
class LastMessagePreviewTests extends IntegrationTest {

    private static JsonNode send(ApiClient client, String conversation, String text) {
        var res = client.post("/api/conversations/" + conversation + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", text));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static JsonNode chatIn(ApiClient client, String id) {
        for (var c : client.get("/api/chats").json()) {
            if (c.path("id").asString().equals(id)) {
                return c;
            }
        }
        throw new AssertionError("列表里没有 " + id);
    }

    @Test
    void listShowsTheLastMessageEachPersonCanSee() {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = a.post("/api/chats", Map.of("userIds", List.of(idOf(b)))).json().path("id").asString();

        // 还没有消息：没有预览
        assertThat(chatIn(a, dm).path("lastMessage").isNull()).isTrue();

        send(a, dm, "第一条");
        var second = send(b, dm, "  第二条\n  换行  了 ");
        var preview = chatIn(a, dm).path("lastMessage");
        assertThat(preview.path("senderId").asString()).isEqualTo(idOf(b));
        assertThat(preview.path("kind").asString()).isEqualTo("text");
        // 空白和换行压成一个空格
        assertThat(preview.path("text").asString()).isEqualTo("第二条 换行 了");

        // 只对自己删掉最后一条：自己的预览退回上一条，别人照旧
        assertThat(a.post("/api/messages/hide", Map.of("messageIds", List.of(second.path("id").asString()))).status())
            .isEqualTo(204);
        assertThat(chatIn(a, dm).path("lastMessage").path("text").asString()).isEqualTo("第一条");
        assertThat(chatIn(b, dm).path("lastMessage").path("text").asString()).isEqualTo("第二条 换行 了");

        // 很长的只留开头
        send(a, dm, "字".repeat(200));
        assertThat(chatIn(b, dm).path("lastMessage").path("text").asString()).hasSize(81).endsWith("…");
    }
}
