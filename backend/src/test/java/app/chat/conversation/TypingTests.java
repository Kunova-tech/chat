package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** 「正在输入」：POST /typing 推 typing 给会话里的其他人，不推给自己；不是成员 404；2 秒内重复的开始只推一次。 */
class TypingTests extends IntegrationTest {

    private String dm(ApiClient a, ApiClient b) {
        return a.post("/api/chats", Map.of("userIds", List.of(idOf(b)))).json().path("id").asString();
    }

    @Test
    void typingReachesTheOthersButNotMe() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = dm(a, b);
        try (var bSocket = StompTestClient.connect(port, b); var aSocket = StompTestClient.connect(port, a)) {
            assertThat(a.post("/api/conversations/" + dm + "/typing", null).status()).isEqualTo(204);

            var event = bSocket.withinOneSecond("typing");
            assertThat(event).isNotNull();
            assertThat(event.path("conversationId").asString()).isEqualTo(dm);
            assertThat(event.path("data").path("userId").asString()).isEqualTo(idOf(a));
            assertThat(event.path("data").path("typing").asBoolean()).isTrue();
            assertThat(event.path("data").has("body")).isFalse();
            // 自己的设备收不到自己的
            assertThat(aSocket.await(e -> "typing".equals(e.path("type").asString()), 400)).isNull();

            // 马上又报一次：2 秒内不再推
            bSocket.drain();
            assertThat(a.post("/api/conversations/" + dm + "/typing", Map.of("typing", true)).status()).isEqualTo(204);
            assertThat(bSocket.await(e -> "typing".equals(e.path("type").asString()), 400)).isNull();

            // 停了：总是推
            assertThat(a.post("/api/conversations/" + dm + "/typing", Map.of("typing", false)).status()).isEqualTo(204);
            var stop = bSocket.withinOneSecond("typing");
            assertThat(stop.path("data").path("typing").asBoolean()).isFalse();
        }
    }

    @Test
    void outsidersGet404() {
        var a = employee("Alice");
        var b = employee("Bob");
        var spy = employee("Spy");
        var dm = dm(a, b);

        var res = spy.post("/api/conversations/" + dm + "/typing", null);
        assertThat(res.status()).isEqualTo(404);
        assertThat(client().post("/api/conversations/" + dm + "/typing", null).status()).isEqualTo(401);
    }
}
