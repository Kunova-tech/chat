package app.chat.calendar.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** 资料卡上的空闲忙碌、工作时间、时区：自己设、同事看；忙闲只看时间段 */
class AvailabilityTests extends IntegrationTest {

    @Autowired
    private JdbcClient jdbc;

    private static String iso(Instant at) {
        return DateTimeFormatter.ISO_INSTANT.format(at);
    }

    private String create(ApiClient who, Instant start, Duration length, List<String> attendees, boolean allDay) {
        var body = new HashMap<String, Object>();
        body.put("title", "会");
        body.put("start", iso(start));
        body.put("end", iso(start.plus(length)));
        body.put("allDay", allDay);
        body.put("timeZone", "UTC");
        body.put("recurrence", "none");
        body.put("reminderMinutes", null);
        body.put("online", false);
        body.put("attendeeIds", attendees);
        var res = who.post("/api/calendar/events", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("eventId").asString();
    }

    private JsonNode availabilityOf(ApiClient viewer, String userId) {
        var res = viewer.get("/api/calendar/availability/" + userId);
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json();
    }

    @Test
    void settingsHaveDefaultsAndCanBeChanged() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);

        var mine = ann.get("/api/calendar/settings").json();
        assertThat(mine.path("timeZone").isNull()).isTrue();
        assertThat(mine.path("workDays").toString()).isEqualTo("[1,2,3,4,5]");
        assertThat(mine.path("workStart").asString()).isEqualTo("09:00");
        assertThat(mine.path("workEnd").asString()).isEqualTo("18:00");

        assertThat(ann.put("/api/calendar/settings/time-zone", Map.of("timeZone", "Asia/Kuala_Lumpur")).status()).isEqualTo(204);
        assertThat(ann.put("/api/calendar/settings/time-zone", Map.of("timeZone", "Mars/Olympus")).status()).isEqualTo(400);
        var saved = ann.put("/api/calendar/settings/work-hours",
            Map.of("workDays", List.of(1, 2, 3, 4, 5, 6), "workStart", "08:30", "workEnd", "17:30"));
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        assertThat(ann.put("/api/calendar/settings/work-hours",
            Map.of("workDays", List.of(1), "workStart", "18:00", "workEnd", "09:00")).status()).isEqualTo(400);
        assertThat(ann.put("/api/calendar/settings/work-hours",
            Map.of("workDays", List.of(8), "workStart", "09:00", "workEnd", "18:00")).status()).isEqualTo(400);

        // 同事看得到
        var seen = availabilityOf(ben, annId);
        assertThat(seen.path("timeZone").asString()).isEqualTo("Asia/Kuala_Lumpur");
        assertThat(seen.path("workDays").toString()).isEqualTo("[1,2,3,4,5,6]");
        assertThat(seen.path("workStart").asString()).isEqualTo("08:30");
        assertThat(seen.path("workEnd").asString()).isEqualTo("17:30");

        assertThat(ben.get("/api/calendar/availability/" + UUID.randomUUID()).status()).isEqualTo(404);
        assertThat(client().get("/api/calendar/availability/" + annId).status()).isEqualTo(401);
    }

    @Test
    void timeZoneChangeAlsoMovesQuietHours() {
        var ann = employee("Ann");
        var annId = UUID.fromString(idOf(ann));
        jdbc.sql("INSERT INTO notification_settings (user_id, time_zone) VALUES (:u, 'Asia/Shanghai')").param("u", annId).update();
        ann.put("/api/calendar/settings/time-zone", Map.of("timeZone", "Europe/London"));
        var zone = jdbc.sql("SELECT time_zone FROM notification_settings WHERE user_id = :u").param("u", annId)
            .query(String.class).single();
        assertThat(zone).isEqualTo("Europe/London");
    }

    @Test
    void busyComesFromMeetingsTheyAttend() {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = idOf(ann);
        var benId = idOf(ben);
        var now = clock.instant();

        var free = availabilityOf(ben, annId);
        assertThat(free.path("busyUntil").isNull()).isTrue();
        assertThat(free.path("nextBusyAt").isNull()).isTrue();

        // Ann 组织、正在开的会，连着下一个会：忙到第二个会结束
        create(ann, now.minus(Duration.ofMinutes(30)), Duration.ofHours(1), List.of(), false);
        create(ann, now.plus(Duration.ofMinutes(30)), Duration.ofMinutes(30), List.of(), false);
        // Ben 请 Ann 开 3 小时后的会：Ann 是被邀请的，算忙
        var later = create(ben, now.plus(Duration.ofHours(3)), Duration.ofHours(1), List.of(annId), false);
        // 全天事件不算
        create(ann, now.truncatedTo(java.time.temporal.ChronoUnit.DAYS), Duration.ofDays(1), List.of(), true);

        var busy = availabilityOf(ben, annId);
        assertThat(Instant.parse(busy.path("busyUntil").asString())).isEqualTo(now.plus(Duration.ofHours(1)));
        assertThat(Instant.parse(busy.path("nextBusyAt").asString())).isEqualTo(now.plus(Duration.ofHours(3)));
        // 回复不参加就不算
        assertThat(ann.put("/api/calendar/events/" + later + "/response", Map.of("response", "declined")).status())
            .isIn(200, 204);
        assertThat(availabilityOf(ben, annId).path("nextBusyAt").isNull()).isTrue();

        // Ben 自己没会
        var benFree = availabilityOf(ann, benId);
        assertThat(benFree.path("busyUntil").isNull()).isTrue();
        // 不给会议标题
        assertThat(busy.toString()).doesNotContain("会");
    }
}
