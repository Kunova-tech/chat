package app.chat.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.identity.ReleaseEvents;
import app.chat.identity.ReleaseLookup;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 发布更新内容时弹通知：每个人（包括发布的人）一条，免打扰的不弹，改字不再弹。 */
class ReleaseNoticeTests extends IntegrationTest {

    @Autowired
    JdbcClient jdbc;

    @Autowired
    ReleaseNoticeListener listener;

    @Test
    void publishingNotifiesEveryoneOnceButNotInQuietHours() throws Exception {
        var email = uniqueEmail("release-push-boss");
        var bossId = accounts.employee(email, "Boss");
        accounts.makePlatformAdmin(bossId);
        jdbc.sql("DELETE FROM release_notes").update();
        try {
            var boss = signedIn(email);
            var reader = employee("Reader");
            var sleeper = employee("Sleeper");
            var bossDevice = device(boss);
            var readerDevice = device(reader);
            var sleeperDevice = device(sleeper);
            // 每天都整天免打扰
            assertThat(sleeper.put("/api/notifications/settings", Map.of("quietEnabled", false, "quietFrom", "22:00",
                "quietTo", "08:00", "quietDaysEnabled", true, "quietDays", List.of(1, 2, 3, 4, 5, 6, 7),
                "timeZone", "UTC")).status()).isEqualTo(200);

            var items = List.of(Map.of("tag", "new", "title", "能快进了"), Map.of("tag", "fixed", "title", "小修"));
            var published = boss.post("/api/platform/releases", Map.of("version", "1.0.0", "big", false, "items", items));
            assertThat(published.status()).as(published.body()).isEqualTo(201);
            var id = published.json().path("id").asString();

            var push = pushes.await(readerDevice, 1).get(0).payload();
            assertThat(push.path("title").asString()).isEqualTo("Chat 更新到 1.0.0");
            assertThat(push.path("body").asString()).isEqualTo("能快进了，还有 1 项");
            assertThat(push.path("url").asString()).isEqualTo("/activity/updates?v=" + id);
            pushes.await(bossDevice, 1);

            assertThat(boss.put("/api/platform/releases/" + id, Map.of("big", false, "items", items)).status()).isEqualTo(200);
            // 直接再投一次给免打扰的人（同步的，不用等）：一条都没有
            listener.deliver(new ReleaseEvents.Published(UUID.fromString(id), List.of(UUID.fromString(idOf(sleeper)))));
            assertThat(pushes.to(sleeperDevice)).isEmpty();
            assertThat(pushes.to(readerDevice)).hasSize(1);
        } finally {
            jdbc.sql("DELETE FROM release_notes").update();
            jdbc.sql("UPDATE users SET platform_admin = false WHERE id = :id").param("id", bossId).update();
        }
    }

    @Test
    void wordingFollowsTheReader() {
        var both = new ReleaseLookup.Brief(UUID.randomUUID(), "1.2.0", "能快进了", "Skip through videos", 3);
        assertThat(ReleaseNoticeListener.payload(both, true)).containsEntry("title", "Chat updated to 1.2.0")
            .containsEntry("body", "Skip through videos, and 2 more");
        var one = new ReleaseLookup.Brief(UUID.randomUUID(), "1.2.1", "小修", null, 1);
        assertThat(ReleaseNoticeListener.payload(one, true)).containsEntry("body", "小修");
    }

    private static String device(ApiClient client) throws Exception {
        var endpoint = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        subscribeAt(client, endpoint);
        return endpoint;
    }

    /** 像浏览器 pushManager.subscribe() 一样订阅 */
    private static void subscribeAt(ApiClient client, String endpoint) throws Exception {
        var generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        var key = (ECPublicKey) generator.generateKeyPair().getPublic();
        var raw = new byte[65];
        raw[0] = 4;
        var x = key.getW().getAffineX().toByteArray();
        var y = key.getW().getAffineY().toByteArray();
        System.arraycopy(x, Math.max(0, x.length - 32), raw, 1 + 32 - Math.min(32, x.length), Math.min(32, x.length));
        System.arraycopy(y, Math.max(0, y.length - 32), raw, 33 + 32 - Math.min(32, y.length), Math.min(32, y.length));
        var encoder = Base64.getUrlEncoder().withoutPadding();
        var res = client.post("/api/notifications/subscriptions", Map.of("endpoint", endpoint,
            "keys", Map.of("p256dh", encoder.encodeToString(raw), "auth", encoder.encodeToString(new byte[16]))));
        assertThat(res.status()).as(res.body()).isEqualTo(204);
    }
}
