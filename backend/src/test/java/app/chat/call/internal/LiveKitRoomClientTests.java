package app.chat.call.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** 问 LiveKit 房间人数：回答怎么解读、令牌带什么权限、连不上时不知道 */
class LiveKitRoomClientTests {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Test
    void parsesAnswers() {
        assertThat(LiveKitRoomClient.parse(200, "{\"participants\":[{\"identity\":\"a\"},{\"identity\":\"b\"}]}"))
            .hasValueSatisfying(list -> assertThat(list).hasSize(2));
        // 房间不在了：LiveKit 1.9 回 200 和空列表；空列表时也可能整个字段都省掉
        assertThat(LiveKitRoomClient.parse(200, "{\"participants\":[]}")).contains(List.of());
        assertThat(LiveKitRoomClient.parse(200, "{}")).contains(List.of());
        assertThat(LiveKitRoomClient.parse(404, "{\"code\":\"not_found\",\"msg\":\"room not found\"}")).contains(List.of());
        assertThat(LiveKitRoomClient.parse(401, "{\"code\":\"unauthenticated\"}")).isEmpty();
        assertThat(LiveKitRoomClient.parse(500, "oops")).isEmpty();
        assertThat(LiveKitRoomClient.parse(200, "not json")).isEmpty();
    }

    /** 正在连、还没连好的（JOINING）不算在里面 */
    @Test
    void onlyActivePeopleAreConnected() {
        var list = LiveKitRoomClient.parse(200, """
            {"participants":[{"identity":"a","sid":"PA_1","state":"ACTIVE"},{"identity":"b","sid":"PA_2","state":"JOINING"}]}
            """).orElseThrow();
        assertThat(LiveKitRoomClient.active(list)).isEqualTo(Map.of("a", "PA_1"));
    }

    @Test
    void apiBaseFollowsBrowserUrlUnlessSet() {
        assertThat(LiveKitRoomClient.apiBase("", "ws://localhost:7880")).isEqualTo("http://localhost:7880");
        assertThat(LiveKitRoomClient.apiBase(null, "wss://rtc.example.com/")).isEqualTo("https://rtc.example.com");
        assertThat(LiveKitRoomClient.apiBase("http://livekit:7880", "wss://rtc.example.com")).isEqualTo("http://livekit:7880");
    }

    @Test
    void asksRoomServiceWithRoomAdminToken() throws Exception {
        var auth = new AtomicReference<String>();
        var body = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/twirp/livekit.RoomService/ListParticipants", exchange -> {
            auth.set(exchange.getRequestHeaders().getFirst("Authorization"));
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] answer = "{\"participants\":[{\"identity\":\"x\"}]}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, answer.length);
            exchange.getResponseBody().write(answer);
            exchange.close();
        });
        server.start();
        try {
            var props = new LiveKitProperties("ws://127.0.0.1:" + server.getAddress().getPort(), "devkey", "secret");
            var client = new LiveKitRoomClient(props, new LiveKitTokens(props), "");

            assertThat(client.participantCount("room-1")).isEqualTo(OptionalInt.of(1));
            assertThat(JSON.readTree(body.get()).path("room").asString()).isEqualTo("room-1");
            assertThat(auth.get()).startsWith("Bearer ");
            var claims = JSON.readTree(Base64.getUrlDecoder().decode(auth.get().substring(7).split("[.]")[1]));
            assertThat(claims.path("iss").asString()).isEqualTo("devkey");
            assertThat(claims.path("video").path("room").asString()).isEqualTo("room-1");
            assertThat(claims.path("video").path("roomAdmin").asBoolean()).isTrue();
            assertThat(claims.path("video").path("roomJoin").isMissingNode()).isTrue();
        } finally {
            server.stop(0);
        }
    }

    @Test
    void unreachableOrNotConfiguredIsUnknown() throws Exception {
        int port;
        try (var socket = new ServerSocket(0)) {
            port = socket.getLocalPort();
        }
        var props = new LiveKitProperties("ws://127.0.0.1:" + port, "devkey", "secret");
        assertThat(new LiveKitRoomClient(props, new LiveKitTokens(props), "").participantCount("room-1")).isEmpty();

        var empty = new LiveKitProperties("", "", "");
        assertThat(new LiveKitRoomClient(empty, new LiveKitTokens(empty), "").participantCount("room-1")).isEmpty();
    }
}
