package app.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.messaging.simp.user.SimpUserRegistry;
import tools.jackson.databind.JsonNode;

/** 「离开」状态：每个连接自己报在不在用，服务器汇总成 online / away / offline，变了才推。 */
@ExtendWith(OutputCaptureExtension.class)
class PresenceStatusTests extends IntegrationTest {

    @Autowired
    private SimpUserRegistry userRegistry;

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

    /** 上报用的序号：真页面每次加一。服务器不保证同一连接的帧按顺序处理，不带序号连着发会被打乱。 */
    private static final AtomicLong SEQ = new AtomicLong();

    private static void report(StompTestClient socket, boolean away) {
        socket.send("/app/presence", Map.of("away", away, "seq", SEQ.incrementAndGet()));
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
            report(first, true);
            assertStatus(nextPresence(benSocket, annId), "away");
            assertThat(statusOf(ben, annId)).isEqualTo("away");
            assertThat(ben.get("/api/presence").json().toString()).contains(annId);

            report(first, false);
            assertStatus(nextPresence(benSocket, annId), "online");

            // 一个离开、一个新开的（新连接默认在用）→ 在线
            report(first, true);
            assertStatus(nextPresence(benSocket, annId), "away");
            var second = StompTestClient.connect(port, ann);
            assertStatus(nextPresence(benSocket, annId), "online");

            // 两个都离开 → 离开；有一个回来 → 在线
            report(second, true);
            assertStatus(nextPresence(benSocket, annId), "away");
            report(second, false);
            assertStatus(nextPresence(benSocket, annId), "online");

            // 离开的那个断开，剩下的在用：还是在线，不推（下面「下一条是离开」那一步也证明了这里没推）
            first.close();
            awaitSessions(annId, 1);
            assertThat(statusOf(ben, annId)).isEqualTo("online");

            // 状态没变的上报不推：下一条关于 Ann 的事件应该就是后面这条「离开」
            report(second, false);
            report(second, true);
            assertStatus(nextPresence(benSocket, annId), "away");
            report(second, true);

            // 最后一个断开 → 不在线
            second.close();
            assertStatus(nextPresence(benSocket, annId), "offline");
            assertThat(statusOf(ben, annId)).isNull();
            assertThat(ben.get("/api/presence").json().toString()).doesNotContain(annId);
        }
        assertThat(client().get("/api/presence/status").status()).isEqualTo(401);
    }

    /**
     * 一个人开着好几个窗口时，每个窗口都要收到推送。线上出过：Spring 的「按顺序处理收到的帧」打开后，
     * 发给同一个人的第二个连接的推送报 "Expected mutable SimpMessageHeaderAccessor" 被丢掉。
     */
    @Test
    void everyConnectionOfARecipientGetsThePush() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var benId = idOf(ben);
        try (var annTab1 = StompTestClient.connect(port, ann); var annTab2 = StompTestClient.connect(port, ann)) {
            try (var benSocket = StompTestClient.connect(port, ben)) {
                assertStatus(nextPresence(annTab1, benId), "online");
                assertStatus(nextPresence(annTab2, benId), "online");
            }
            assertStatus(nextPresence(annTab1, benId), "offline");
            assertStatus(nextPresence(annTab2, benId), "offline");
        }
    }

    /** 页面每次上报带递增的 seq：晚到的旧上报（seq 更小）不能盖掉新的。 */
    @Test
    void anOlderReportArrivingLateIsIgnored() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        try (var benSocket = StompTestClient.connect(port, ben); var annSocket = StompTestClient.connect(port, ann)) {
            assertStatus(nextPresence(benSocket, annId), "online");

            annSocket.send("/app/presence", Map.of("away", true, "seq", 2));
            annSocket.send("/app/presence", Map.of("away", false, "seq", 1));
            assertStatus(nextPresence(benSocket, annId), "away");
            assertThat(statusOf(ben, annId)).isEqualTo("away");

            // 更新的上报照常生效
            annSocket.send("/app/presence", Map.of("away", false, "seq", 3));
            assertStatus(nextPresence(benSocket, annId), "online");
        }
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

            report(annSocket, true);
            report(annSocket, false);
            report(annSocket, true);
            assertStatus(nextPresence(benSocket, annId), "away");
            assertThat(benSocket.await(e -> "presence.changed".equals(e.path("type").asString())
                && annId.equals(e.path("data").path("userId").asString()), NO_PUSH_WAIT)).isNull();
        }
    }

    @Test
    void awayAndBackWithinAMomentPushesNothing() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        try (var benSocket = StompTestClient.connect(port, ben); var annSocket = StompTestClient.connect(port, ann)) {
            assertStatus(nextPresence(benSocket, annId), "online");

            report(annSocket, true);
            report(annSocket, false);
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
            report(annSocket, true);
            assertStatus(nextPresence(benSocket, annId), "away");
            assertThat(annSocket.isConnected()).isTrue();
        }
        assertThat(output.getAll()).doesNotContain("marker-7f3a");
    }

    /** 最后在线时间：最后一个连接断开时记下来，同事在资料卡上看得到；没下线过是空的，不认识的人 404。 */
    @Test
    void lastSeenIsRecordedWhenThePersonGoesOffline() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        var path = "/api/presence/" + annId + "/last-seen";
        assertThat(ben.get(path).status()).isEqualTo(200);
        assertThat(ben.get(path).json().path("lastSeenAt").isNull()).isTrue();
        assertThat(ben.get("/api/presence/last-seen").json().has(annId.toString())).isFalse();

        var before = java.time.Instant.now().minusSeconds(1);
        try (var benSocket = StompTestClient.connect(port, ben)) {
            try (var annSocket = StompTestClient.connect(port, ann)) {
                assertStatus(nextPresence(benSocket, annId), "online");
            }
            assertStatus(nextPresence(benSocket, annId), "offline");
        }
        var seen = java.time.Instant.parse(ben.get(path).json().path("lastSeenAt").asString());
        assertThat(seen).isAfter(before).isBefore(java.time.Instant.now().plusSeconds(1));
        // 名单上一次要全部人的，时间一样
        assertThat(java.time.Instant.parse(ben.get("/api/presence/last-seen").json().path(annId.toString()).asString())).isEqualTo(seen);
        assertThat(client().get("/api/presence/last-seen").status()).isEqualTo(401);

        assertThat(ben.get("/api/presence/" + java.util.UUID.randomUUID() + "/last-seen").status()).isEqualTo(404);
        assertThat(client().get(path).status()).isEqualTo(401);
    }

    private static java.time.Instant lastSeen(ApiClient viewer, String userId) {
        return java.time.Instant.parse(viewer.get("/api/presence/" + userId + "/last-seen").json().path("lastSeenAt").asString());
    }

    /** 选「显示为离线」不露馅：同事看到的最后在线是选的那一刻，不是上一次下线的旧时间；之后隐身着关掉网页，时间不再变 */
    @Test
    void lookingOfflineShowsTheMomentItWasChosen() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        try (var benSocket = StompTestClient.connect(port, ben)) {
            try (var annSocket = StompTestClient.connect(port, ann)) {
                assertStatus(nextPresence(benSocket, annId), "online");
            }
            assertStatus(nextPresence(benSocket, annId), "offline");
            var lastTime = lastSeen(ben, annId);

            java.time.Instant chosen;
            try (var annSocket = StompTestClient.connect(port, ann)) {
                assertStatus(nextPresence(benSocket, annId), "online");
                ann.put("/api/me/presence", Map.of("status", "offline"));
                assertThat(statusOf(ben, annId)).isNull();
                chosen = lastSeen(ben, annId);
                assertThat(chosen).isAfter(lastTime);
            }
            awaitSessions(annId, 0);
            assertThat(lastSeen(ben, annId)).isEqualTo(chosen);
        }
    }

    /** 离开的人也看得到最后在线：从最后一次在用算起；离开着关掉、或者重连后又报离开，都不会变成「刚刚」 */
    @Test
    void awayKeepsTheTimeThePersonWasLastActive() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        var hour = 3_600_000L;
        try (var benSocket = StompTestClient.connect(port, ben)) {
            java.time.Instant active;
            try (var annSocket = StompTestClient.connect(port, ann)) {
                assertStatus(nextPresence(benSocket, annId), "online");
                annSocket.send("/app/presence", Map.of("away", true, "seq", SEQ.incrementAndGet(), "idleMs", hour));
                assertStatus(nextPresence(benSocket, annId), "away");
                active = lastSeen(ben, annId);
                assertThat(active).isBetween(java.time.Instant.now().minusSeconds(3_660), java.time.Instant.now().minusSeconds(3_590));
            }
            assertStatus(nextPresence(benSocket, annId), "offline");
            assertThat(lastSeen(ben, annId)).isEqualTo(active);

            try (var annSocket = StompTestClient.connect(port, ann)) {
                assertStatus(nextPresence(benSocket, annId), "online");
                annSocket.send("/app/presence", Map.of("away", true, "seq", SEQ.incrementAndGet(), "idleMs", hour + 60_000));
                assertStatus(nextPresence(benSocket, annId), "away");
                assertThat(lastSeen(ben, annId)).isEqualTo(active);

                // 自己选「显示为离开」：从选的那一刻算
                ann.put("/api/me/presence", Map.of("status", "auto"));
                report(annSocket, false);
                assertStatus(nextPresence(benSocket, annId), "online");
                ann.put("/api/me/presence", Map.of("status", "away"));
                assertThat(lastSeen(ben, annId)).isAfter(java.time.Instant.now().minusSeconds(30));
            }
        }
    }

    /** 设了忙碌的人：正在用时最后在线就是现在；一直没动就停在最后一次在用 */
    @Test
    void busyPeopleHaveALastSeenTimeToo() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        java.time.Instant active;
        try (var annSocket = StompTestClient.connect(port, ann)) {
            ann.put("/api/me/presence", Map.of("status", "busy"));
            assertThat(lastSeen(ben, annId)).isAfter(java.time.Instant.now().minusSeconds(5));
            annSocket.send("/app/presence", Map.of("away", true, "seq", SEQ.incrementAndGet(), "idleMs", 600_000));
            org.awaitility.Awaitility.await().untilAsserted(() ->
                assertThat(lastSeen(ben, annId)).isBefore(java.time.Instant.now().minusSeconds(590)));
            active = lastSeen(ben, annId);
            assertThat(statusOf(ben, annId)).isEqualTo("busy");
            assertThat(java.time.Instant.parse(ben.get("/api/presence/last-seen").json().path(annId).asString())).isEqualTo(active);

            // 「显示为离开」：之后又动了，同事也看不出来
            report(annSocket, false);
            ann.put("/api/me/presence", Map.of("status", "away"));
            var chosen = lastSeen(ben, annId);
            assertThat(chosen).isAfter(active);
            Thread.sleep(50);
            assertThat(lastSeen(ben, annId)).isEqualTo(chosen);
        }
    }

    /** 自己设状态（像 Teams）：同事看到设的那个，「显示为离线」看着不在线，回到 auto 又按在用算；乱填的值 400 */
    @Test
    void aChosenStatusIsWhatColleaguesSee() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        assertThat(ann.get("/api/me/presence").json().path("status").asString()).isEqualTo("auto");
        try (var benSocket = StompTestClient.connect(port, ben); var annSocket = StompTestClient.connect(port, ann)) {
            assertStatus(nextPresence(benSocket, annId), "online");

            var res = ann.put("/api/me/presence", Map.of("status", "dnd"));
            assertThat(res.status()).isEqualTo(200);
            assertThat(res.json().path("status").asString()).isEqualTo("dnd");
            assertStatus(nextPresence(benSocket, annId), "dnd");
            assertThat(statusOf(ben, annId)).isEqualTo("dnd");
            // 自己的连接收到 presence.chosen，别的设备上的菜单跟着变
            assertThat(annSocket.await(e -> "presence.chosen".equals(e.path("type").asString()))
                .path("data").path("status").asString()).isEqualTo("dnd");

            ann.put("/api/me/presence", Map.of("status", "offline"));
            assertStatus(nextPresence(benSocket, annId), "offline");
            assertThat(statusOf(ben, annId)).isNull();
            assertThat(ben.get("/api/presence").json().toString()).doesNotContain(annId);

            ann.put("/api/me/presence", Map.of("status", "auto"));
            assertStatus(nextPresence(benSocket, annId), "online");
            assertThat(ann.get("/api/me/presence").json().path("status").asString()).isEqualTo("auto");

            assertThat(ann.put("/api/me/presence", Map.of("status", "sleeping")).status()).isEqualTo(400);
        }
        assertThat(client().get("/api/me/presence").status()).isEqualTo(401);
    }
}
