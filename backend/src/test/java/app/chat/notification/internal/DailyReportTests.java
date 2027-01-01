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
 * 日报（V70、V71）：部门频道上开了日报，部门里的人工作日到点（部门定，默认 17:30，按自己的时区）收到一次「该写日报了」，点开是部门频道；
 * 哪天提醒看各人「工作时间」里的上班日（没设过是周一到周五），一天只一次，关了就不提醒。没连频道开不了日报。
 */
class DailyReportTests extends IntegrationTest {

    /** 2027-01-04 是周一；没存过通知设置的人按默认时区 Asia/Shanghai 算 */
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");

    @Autowired
    private DailyReportJob job;

    @Test
    void departmentPeopleAreRemindedOnWeekdaysAtHalfPastFive() throws Exception {
        var leader = employee("Leader");
        var worker = employee("Worker");
        var bystander = employee("Bystander");
        var teamId = createTeam("Daily", leader, worker);
        // 只提醒部门里、并且在频道里的人：Worker 在频道里；Bystander 在部门里但不在频道里（不会被加进去，也不提醒）
        var channel = channel(leader, teamId, "日报", List.of(idOf(worker)));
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

        var res = admin.post("/api/admin/departments/" + department + "/members",
            Map.of("userIds", List.of(idOf(worker), idOf(bystander))));
        assertThat(res.status()).isEqualTo(200);
        var device = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        subscribeAt(worker, device);
        var bystanderDevice = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        subscribeAt(bystander, bystanderDevice);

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
        assertThat(pushes.to(bystanderDevice)).isEmpty();
        assertThat(bystander.get("/api/conversations/" + channel).status()).isEqualTo(404);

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

        // 部门自己定时间：改成 9 点，17:31 不提醒，9:01 提醒
        assertThat(admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true, "at", "9点"))
            .code()).isEqualTo("invalid_time");
        var nine = admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true, "at", "09:00"));
        assertThat(nine.json().path("dailyReportAt").asString()).isEqualTo("09:00");
        clock.set(LocalDateTime.of(2027, 1, 12, 17, 31).atZone(ZONE).toInstant());
        job.remind();
        assertThat(pushes.to(device)).hasSize(1);
        clock.set(LocalDateTime.of(2027, 1, 13, 9, 1).atZone(ZONE).toInstant());
        job.remind();
        assertThat(pushes.await(device, 2)).hasSize(2);
        // 当天改了时间：按新时间再提醒一次（19:42 改的，19:43 到）；同一个时间不再发
        admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true, "at", "19:42"));
        clock.set(LocalDateTime.of(2027, 1, 13, 19, 43).atZone(ZONE).toInstant());
        job.remind();
        assertThat(pushes.await(device, 3)).hasSize(3);
        clock.advance(Duration.ofMinutes(5));
        job.remind();
        assertThat(pushes.to(device)).hasSize(3);
        // 改走再改回来：没提醒过的 19:45 提醒一次，已经提醒过的 19:42 不再提醒
        admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true, "at", "19:45"));
        job.remind();
        assertThat(pushes.await(device, 4)).hasSize(4);
        admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true, "at", "19:42"));
        assertThat(job.remind()).isZero();
        admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true, "at", "19:45"));
        assertThat(job.remind()).isZero();
        // 第二天从头算
        admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true, "at", "19:42"));
        clock.set(LocalDateTime.of(2027, 1, 14, 19, 43).atZone(ZONE).toInstant());
        job.remind();
        assertThat(pushes.await(device, 5)).hasSize(5);
        // 只开关、不带时间：时间不变
        var off = admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", false));
        assertThat(off.json().path("dailyReportAt").asString()).isEqualTo("19:42");
    }

    @Test
    void someoneInTwoDepartmentsIsRemindedForBoth() throws Exception {
        var leader = employee("Leader");
        var worker = employee("Worker");
        var teamId = createTeam("Two", leader, worker);
        var tech = channel(leader, teamId, "技术日报", List.of(idOf(worker)));
        var hr = channel(leader, teamId, "人事日报", List.of(idOf(worker)));
        var admin = companyAdmin();
        var tag = UUID.randomUUID().toString().substring(0, 8);
        var departments = Map.of("Tech " + tag, tech, "HR " + tag, hr);
        var ids = new HashMap<String, String>();
        departments.forEach((name, channel) -> {
            var id = department(admin, name);
            ids.put(channel, id);
            admin.put("/api/admin/departments/" + id + "/channel", Map.of("channelId", channel));
            assertThat(admin.put("/api/admin/departments/" + id + "/daily-report", Map.of("on", true)).status()).isEqualTo(200);
            assertThat(admin.post("/api/admin/departments/" + id + "/members", Map.of("userIds", List.of(idOf(worker)))).status())
                .isEqualTo(200);
        });
        var device = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        subscribeAt(worker, device);

        // 两个部门都是 17:30：合成一条，两个频道都写上
        clock.set(LocalDateTime.of(2027, 1, 4, 17, 31).atZone(ZONE).toInstant());
        job.remind();
        var both = pushes.await(device, 1).getFirst().payload();
        assertThat(both.path("body").asString()).contains("#技术日报").contains("#人事日报");
        clock.advance(Duration.ofMinutes(5));
        job.remind();
        assertThat(pushes.to(device)).hasSize(1);

        // 一个改成 18:00：各提醒各的，通知的 tag 不一样，后一条不会盖掉前一条
        assertThat(admin.put("/api/admin/departments/" + ids.get(hr) + "/daily-report", Map.of("on", true, "at", "18:00")).status())
            .isEqualTo(200);
        clock.set(LocalDateTime.of(2027, 1, 5, 17, 31).atZone(ZONE).toInstant());
        job.remind();
        assertThat(pushes.await(device, 2).get(1).payload().path("url").asString()).isEqualTo("/t/" + teamId + "/c/" + tech);
        clock.set(LocalDateTime.of(2027, 1, 5, 18, 1).atZone(ZONE).toInstant());
        job.remind();
        job.remind();
        var later = pushes.await(device, 3);
        assertThat(later).hasSize(3);
        assertThat(later.get(2).payload().path("url").asString()).isEqualTo("/t/" + teamId + "/c/" + hr);
        assertThat(later.get(2).payload().path("tag").asString()).isNotEqualTo(later.get(1).payload().path("tag").asString());
    }

    @Test
    void remindersFollowEachPersonsWorkDays() throws Exception {
        var leader = employee("Leader");
        var weekend = employee("Weekend");
        var usual = employee("Usual");
        var never = employee("Never");
        var teamId = createTeam("Shifts", leader, weekend, usual, never);
        var channel = channel(leader, teamId, "日报", List.of(idOf(weekend), idOf(usual), idOf(never)));
        var admin = companyAdmin();
        var department = department(admin, "Shifts " + UUID.randomUUID().toString().substring(0, 8));
        assertThat(admin.put("/api/admin/departments/" + department + "/channel", Map.of("channelId", channel)).status())
            .isEqualTo(200);
        assertThat(admin.put("/api/admin/departments/" + department + "/daily-report", Map.of("on", true)).status())
            .isEqualTo(200);
        assertThat(admin.post("/api/admin/departments/" + department + "/members",
            Map.of("userIds", List.of(idOf(weekend), idOf(usual), idOf(never)))).status()).isEqualTo(200);
        // Weekend 周三休息、周六上班，15:00 就下班（下班时刻不影响几点提醒）；Usual 没设过；Never 一天都不上班
        workDays(weekend, List.of(1, 2, 4, 5, 6), "15:00");
        workDays(never, List.of(), "18:00");
        var weekendDevice = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        subscribeAt(weekend, weekendDevice);
        var usualDevice = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        subscribeAt(usual, usualDevice);
        var neverDevice = "https://fcm.googleapis.com/fcm/send/" + UUID.randomUUID();
        subscribeAt(never, neverDevice);

        // 2027-01-06 是周三：只有 Usual 收到
        clock.set(LocalDateTime.of(2027, 1, 6, 17, 31).atZone(ZONE).toInstant());
        job.remind();
        pushes.await(usualDevice, 1);
        assertThat(pushes.to(weekendDevice)).isEmpty();

        // 2027-01-09 是周六：只有 Weekend 收到
        clock.set(LocalDateTime.of(2027, 1, 9, 17, 31).atZone(ZONE).toInstant());
        job.remind();
        pushes.await(weekendDevice, 1);
        assertThat(pushes.to(usualDevice)).hasSize(1);

        // 2027-01-10 是周日：谁都不收
        clock.set(LocalDateTime.of(2027, 1, 10, 17, 31).atZone(ZONE).toInstant());
        job.remind();
        assertThat(pushes.to(weekendDevice)).hasSize(1);
        assertThat(pushes.to(usualDevice)).hasSize(1);
        assertThat(pushes.to(neverDevice)).isEmpty();
    }

    private static void workDays(ApiClient client, List<Integer> days, String end) {
        var res = client.put("/api/calendar/settings/work-hours",
            Map.of("workDays", days, "workStart", "09:00", "workEnd", end));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
    }

    private static String channel(ApiClient leader, String teamId, String name, List<String> memberIds) {
        var body = new HashMap<String, Object>();
        body.put("name", name);
        body.put("isPrivate", true);
        body.put("memberIds", memberIds);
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
