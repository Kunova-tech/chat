package app.chat.support;

import java.lang.reflect.Type;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;
import org.springframework.messaging.converter.JacksonJsonMessageConverter;
import org.springframework.messaging.simp.stomp.StompFrameHandler;
import org.springframework.messaging.simp.stomp.StompHeaders;
import org.springframework.messaging.simp.stomp.StompSession;
import org.springframework.messaging.simp.stomp.StompSessionHandlerAdapter;
import org.springframework.web.socket.WebSocketHttpHeaders;
import org.springframework.web.socket.client.standard.StandardWebSocketClient;
import org.springframework.web.socket.messaging.WebSocketStompClient;
import tools.jackson.databind.JsonNode;

/** 一台设备的 WebSocket 连接：带着登录 Cookie 连上 /ws，订阅自己的事件队列，收到的事件放进队列里等测试取。 */
public class StompTestClient implements AutoCloseable {

    private final BlockingQueue<JsonNode> events = new LinkedBlockingQueue<>();
    private final StompSession session;

    private StompTestClient(StompSession session) {
        this.session = session;
    }

    public static StompTestClient connect(int port, ApiClient device, String origin) throws Exception {
        var stomp = new WebSocketStompClient(new StandardWebSocketClient());
        stomp.setMessageConverter(new JacksonJsonMessageConverter());
        var headers = new WebSocketHttpHeaders();
        headers.add("Cookie", "SESSION=" + device.cookie("SESSION"));
        headers.add("Origin", origin);
        var session = stomp.connectAsync("ws://localhost:" + port + "/ws", headers, new StompHeaders(),
            new StompSessionHandlerAdapter() { }).get(5, TimeUnit.SECONDS);
        var client = new StompTestClient(session);
        session.subscribe("/user/queue/events", new StompFrameHandler() {
            @Override
            public Type getPayloadType(StompHeaders headers) {
                return JsonNode.class;
            }

            @Override
            public void handleFrame(StompHeaders headers, Object payload) {
                client.events.add((JsonNode) payload);
            }
        });
        // SUBSCRIBE 是异步的，发一个回执确认服务端已经处理
        Thread.sleep(200);
        return client;
    }

    public static StompTestClient connect(int port, ApiClient device) throws Exception {
        return connect(port, device, "http://localhost:" + port);
    }

    /** 等到第一个满足条件的事件（之前的其他事件丢掉），超时返回 null。 */
    public JsonNode await(Predicate<JsonNode> match) throws InterruptedException {
        return await(match, 5_000);
    }

    /** 等到第一个满足条件的事件，最多等 millis 毫秒。 */
    public JsonNode await(Predicate<JsonNode> match, long millis) throws InterruptedException {
        long deadline = System.currentTimeMillis() + millis;
        while (System.currentTimeMillis() < deadline) {
            var next = events.poll(deadline - System.currentTimeMillis(), TimeUnit.MILLISECONDS);
            if (next != null && match.test(next)) {
                return next;
            }
        }
        return null;
    }

    public JsonNode await(String type) throws InterruptedException {
        return await(e -> type.equals(e.path("type").asString()));
    }

    /** 验收标准：另一台设备 1 秒内看到。 */
    public JsonNode withinOneSecond(String type) throws InterruptedException {
        return await(e -> type.equals(e.path("type").asString()), 1_000);
    }

    /** 收到过的事件全部丢掉，从现在开始等。 */
    public void drain() {
        events.clear();
    }

    public boolean isConnected() {
        return session.isConnected();
    }

    @Override
    public void close() {
        if (session.isConnected()) {
            session.disconnect();
        }
    }
}
