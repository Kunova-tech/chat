package app.chat.call;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.IntegrationTest;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

/** 服务器上还没配 LiveKit（环境变量留空）：应用照常启动，其他功能正常，发起和加入通话回 503 calls_unavailable */
@TestPropertySource(properties = {"chat.livekit.url=", "chat.livekit.api-key=", "chat.livekit.api-secret="})
class CallsUnavailableTests extends IntegrationTest {

    @Test
    void appWorksButCallsAreUnavailable() {
        var alice = signedUp(uniqueEmail("alice"), "Alice");
        var bob = signedUp(uniqueEmail("bob"), "Bob");
        var chat = alice.post("/api/chats", Map.of("userIds", java.util.List.of(idOf(bob))));
        assertThat(chat.status()).as(chat.body()).isIn(200, 201);
        var id = chat.json().path("id").asString();

        var start = alice.post("/api/conversations/" + id + "/calls", Map.of("kind", "voice"));
        assertThat(start.status()).as(start.body()).isEqualTo(503);
        assertThat(start.json().path("code").asString()).isEqualTo("calls_unavailable");

        var join = bob.post("/api/calls/" + UUID.randomUUID() + "/join", Map.of());
        assertThat(join.status()).as(join.body()).isEqualTo(503);

        // 没有留下通话，其他接口照常
        assertThat(alice.get("/api/conversations/" + id + "/calls/active").status()).isEqualTo(204);
        assertThat(alice.get("/api/conversations/" + id).status()).isEqualTo(200);
    }
}
