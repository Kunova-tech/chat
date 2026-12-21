package app.chat.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * 日报（V70）：部门频道上开了日报，部门里的人工作日 17:30（自己的时区）收到一次「该写日报了」，点开是部门频道；
 * 周末不提醒，一天只一次，关了就不提醒。没连频道开不了日报。
 */
class DailyReportTests extends IntegrationTest {

    /** 2027-01-04 是周一；没存过通知设置的人按默认时区 Asia/Shanghai 算 */
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");

    @Autowired
    private DailyReportJob job;

    @Test
    void departmentPeopleAreRemindedOnWeekdaysAtHalfPastFive() throws Exception {
        var leader = employee("Leader");
        var teamId = createTeam("Daily", leader);
        var channel = channel(leader, teamId, "日报");
        var admin = companyAdmin();
        var department = department(admin, "Daily " + UUID.randomUUID().toString().substring(0, 8));

        // 没连频道开不了
        assertThat(admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true)).code())
            .isEqualTo("no_department_channel");
        assertThat(admin.put("/api/admin/departments/" + department + "/channel", Map.of("channelId", channel)).status())
            .isEqualTo(200);
        var on = admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true));
        assertThat(on.status()).as(on.body()).isEqualTo(200);
        assertThat(on.json().path("dailyReport").asBoolean()).isTrue();

        var worker = employee("Worker");
        var res = admin.post("/api/admin/departments/" + department + "/members",
            Map.of("userIds", List.of(idOf(worker))));
        assertThat(res.status()).isEqualTo(200);
        var device = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        subscribeAt(worker, device);

        // 周一 17:00 还没到
        clock.set(LocalDateTime.of(2027, 1, 4, 17, 0).atZone(ZONE).toInstant());
        job.remind();
        assertThat(pushes.to(device)).isEmpty();

        // 17:31 到了：一条，点开是部门频道
        clock.set(LocalDateTime.of(2027, 1, 4, 17, 31).atZone(ZONE).toInstant());
        job.remind();
        var pushed = pushes.await(device, 1).getFirst().payload();
        assertThat(pushed.path("title").asString()).isEqualTo("该写日报了");
        assertThat(pushed.path("body").asString()).contains("#日报");
        assertThat(pushed.path("url").asString()).isEqualTo("/t/" + teamId + "/c/" + channel);

        // 同一天不再发
        clock.advance(Duration.ofMinutes(5));
        job.remind();
        assertThat(pushes.to(device)).hasSize(1);

        // 周六不提醒
        clock.set(LocalDateTime.of(2027, 1, 9, 17, 31).atZone(ZONE).toInstant());
        job.remind();
        assertThat(pushes.to(device)).hasSize(1);

        // 关了以后周一也不提醒
        assertThat(admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", false)).status())
            .isEqualTo(200);
        clock.set(LocalDateTime.of(2027, 1, 11, 17, 31).atZone(ZONE).toInstant());
        job.remind();
        assertThat(pushes.to(device)).hasSize(1);
    }

    private static String channel(ApiClient leader, String teamId, String name) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        body.put("isPrivate", true);
        body.put("memberIds", List.of());
        var res = leader.post("/api/teams/" + teamId + "/channels", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    private static String department(ApiClient admin, String name) {
        var res = admin.post("/api/admin/departments", Map.of("nameEn", name));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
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
