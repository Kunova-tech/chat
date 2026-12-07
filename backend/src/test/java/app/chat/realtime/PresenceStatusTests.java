package app.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.task.SyncTaskExecutor;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.broker.OrderedMessageChannelDecorator;
import org.springframework.messaging.simp.user.SimpUserRegistry;
import org.springframework.messaging.support.ExecutorSubscribableChannel;
import tools.jackson.databind.JsonNode;

/** 「离开」状态：每个连接自己报在不在用，服务器汇总成 online / away / offline，变了才推。 */
@ExtendWith(OutputCaptureExtension.class)
class PresenceStatusTests extends IntegrationTest {

    @Autowired
    private SimpUserRegistry userRegistry;

    @Autowired
    @Qualifier("clientInboundChannel")
    private MessageChannel clientInboundChannel;

    /** 等服务器处理完断开：这个人只剩 n 个连接。断开是异步的，close() 返回时服务器不一定知道。 */
    private void awaitSessions(String userId, int n) throws InterruptedException {
        var deadline = System.currentTimeMillis() + 5_000;
        while (sessionCount(userId) != n) {
            assertThat(System.currentTimeMillis()).as("server still sees %s connections of %s", sessionCount(userId), userId)
                .isLessThan(deadline);
            Thread.sleep(50);
        }
    }

    private int sessionCount(String userId) {
        var user = userRegistry.getUser(userId);
        return user == null ? 0 : user.getSessions().size();
    }

    /** 观察者收到的、关于 userId 的下一条 presence.changed（中间别人的事件丢掉）。 */
    private static JsonNode nextPresence(StompTestClient observer, String userId) throws InterruptedException {
        return observer.await(e -> "presence.changed".equals(e.path("type").asString())
            && userId.equals(e.path("data").path("userId").asString()));
    }

    private static void assertStatus(JsonNode event, String status) {
        assertThat(event).as("presence.changed with status " + status).isNotNull();
        assertThat(event.path("data").path("status").asString()).isEqualTo(status);
        assertThat(event.path("data").path("online").asBoolean()).isEqualTo(!"offline".equals(status));
    }

    private static String statusOf(ApiClient viewer, String userId) {
        var res = viewer.get("/api/presence/status");
        assertThat(res.status()).isEqualTo(200);
        assertThat(res.json().isObject()).isTrue();
        var node = res.json().path(userId);
        return node.isMissingNode() ? null : node.asString();
    }

    @Test
    void statusFollowsEveryConnectionOfAPerson() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        try (var benSocket = StompTestClient.connect(port, ben); var first = StompTestClient.connect(port, ann)) {
            assertStatus(nextPresence(benSocket, annId), "online");
            assertThat(statusOf(ben, annId)).isEqualTo("online");

            // 唯一的连接说没在用 → 离开；离开也算在线
            first.send("/app/presence", Map.of("away", true));
            assertStatus(nextPresence(benSocket, annId), "away");
            assertThat(statusOf(ben, annId)).isEqualTo("away");
            assertThat(ben.get("/api/presence").json().toString()).contains(annId);

            first.send("/app/presence", Map.of("away", false));
            assertStatus(nextPresence(benSocket, annId), "online");

            // 一个离开、一个新开的（新连接默认在用）→ 在线
            first.send("/app/presence", Map.of("away", true));
            assertStatus(nextPresence(benSocket, annId), "away");
            var second = StompTestClient.connect(port, ann);
            assertStatus(nextPresence(benSocket, annId), "online");

            // 两个都离开 → 离开；有一个回来 → 在线
            second.send("/app/presence", Map.of("away", true));
            assertStatus(nextPresence(benSocket, annId), "away");
            second.send("/app/presence", Map.of("away", false));
            assertStatus(nextPresence(benSocket, annId), "online");

            // 离开的那个断开，剩下的在用：还是在线，不推（下面「下一条是离开」那一步也证明了这里没推）
            first.close();
            awaitSessions(annId, 1);
            assertThat(statusOf(ben, annId)).isEqualTo("online");

            // 状态没变的上报不推：下一条关于 Ann 的事件应该就是后面这条「离开」
            second.send("/app/presence", Map.of("away", false));
            second.send("/app/presence", Map.of("away", true));
            assertStatus(nextPresence(benSocket, annId), "away");
            second.send("/app/presence", Map.of("away", true));

            // 最后一个断开 → 不在线
            second.close();
            assertStatus(nextPresence(benSocket, annId), "offline");
            assertThat(statusOf(ben, annId)).isNull();
            assertThat(ben.get("/api/presence").json().toString()).doesNotContain(annId);
        }
        assertThat(client().get("/api/presence/status").status()).isEqualTo(401);
    }

    /** 推送合并窗口（1 秒）再多等一点：这段时间里没来就是不会来了。 */
    private static final long NO_PUSH_WAIT = 2_500;

    @Test
    void rapidTogglesBecomeOnePushWithTheFinalStatus() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        try (var benSocket = StompTestClient.connect(port, ben); var annSocket = StompTestClient.connect(port, ann)) {
            assertStatus(nextPresence(benSocket, annId), "online");

            annSocket.send("/app/presence", Map.of("away", true));
            annSocket.send("/app/presence", Map.of("away", false));
            annSocket.send("/app/presence", Map.of("away", true));
            assertStatus(nextPresence(benSocket, annId), "away");
            assertThat(benSocket.await(e -> "presence.changed".equals(e.path("type").asString())
                && annId.equals(e.path("data").path("userId").asString()), NO_PUSH_WAIT)).isNull();
        }
    }

    /**
     * 客户端发来的帧在收帧的线程上同步处理（同一个连接的帧按顺序），而且没开 preserveReceiveOrder：
     * 开了它 Spring 给同一个人的第二个连接推送会失败（见 WebSocketConfig、MessagingFlowTests.everyDeviceOfARecipientGetsThePush）。
     * 线程池乱序在本机很难撞上，所以直接查配置，不靠碰运气的端到端测试。
     */
    @Test
    void framesFromOneConnectionAreHandledInOrderWithoutPreserveReceiveOrder() throws Exception {
        assertThat(clientInboundChannel).isInstanceOf(ExecutorSubscribableChannel.class);
        assertThat(((ExecutorSubscribableChannel) clientInboundChannel).getExecutor()).isInstanceOf(SyncTaskExecutor.class);
        assertThat(OrderedMessageChannelDecorator.supportsOrderedMessages(clientInboundChannel)).isFalse();

        // 连发很多条，最后一条说了算
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        try (var benSocket = StompTestClient.connect(port, ben); var annSocket = StompTestClient.connect(port, ann)) {
            assertStatus(nextPresence(benSocket, annId), "online");
            for (int i = 0; i < 200; i++) {
                annSocket.send("/app/presence", Map.of("away", i % 2 == 0));
            }
            annSocket.send("/app/presence", Map.of("away", true));
            assertStatus(nextPresence(benSocket, annId), "away");
            assertThat(statusOf(ben, annId)).isEqualTo("away");
        }
    }

    @Test
    void awayAndBackWithinAMomentPushesNothing() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        try (var benSocket = StompTestClient.connect(port, ben); var annSocket = StompTestClient.connect(port, ann)) {
            assertStatus(nextPresence(benSocket, annId), "online");

            annSocket.send("/app/presence", Map.of("away", true));
            annSocket.send("/app/presence", Map.of("away", false));
            assertThat(benSocket.await(e -> "presence.changed".equals(e.path("type").asString())
                && annId.equals(e.path("data").path("userId").asString()), NO_PUSH_WAIT)).isNull();
            // 查询读的是现在的状态，不用等
            assertThat(statusOf(ben, annId)).isEqualTo("online");
        }
    }

    @Test
    void brokenReportsAreIgnoredAndNeverLogged(CapturedOutput output) throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        try (var benSocket = StompTestClient.connect(port, ben); var annSocket = StompTestClient.connect(port, ann)) {
            assertStatus(nextPresence(benSocket, annId), "online");

            annSocket.sendRaw("/app/presence", "not-json-marker-7f3a");
            annSocket.sendRaw("/app/presence", "{\"away\":\"marker-7f3a\"}");
            annSocket.sendRaw("/app/presence", "[\"marker-7f3a\"]");
            annSocket.sendRaw("/app/presence", "");

            // 坏的都不算；连接还能用，下一条正常的上报照样生效
            annSocket.send("/app/presence", Map.of("away", true));
            assertStatus(nextPresence(benSocket, annId), "away");
            assertThat(annSocket.isConnected()).isTrue();
        }
        assertThat(output.getAll()).doesNotContain("marker-7f3a");
    }
}
