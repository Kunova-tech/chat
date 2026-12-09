package app.chat.calendar.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 「+」里的几种：任务（打勾）、生日（每年）、工作地点、外出和专注时间（算忙、自动拒绝） */
class CalendarKindsTests extends IntegrationTest {

    record Person(ApiClient client, String id) {
    }

    private Person person(String name) {
        var client = signedUp(uniqueEmail(name.toLowerCase()), name);
        return new Person(client, idOf(client));
    }

    private Instant now() {
        return clock.instant();
    }

    private static String iso(Instant at) {
        return DateTimeFormatter.ISO_INSTANT.format(at);
    }

    private static Instant midnight(LocalDate day) {
        return day.atStartOfDay(ZoneOffset.UTC).toInstant();
    }

    private LocalDate today() {
        return now().atZone(ZoneOffset.UTC).toLocalDate();
    }

    private Map<String, Object> body(String kind, String title, Instant start, Instant end, boolean allDay) {
        var body = new HashMap<String, Object>();
        body.put("kind", kind);
        body.put("title", title);
        body.put("start", iso(start));
        body.put("end", iso(end));
        body.put("allDay", allDay);
        body.put("timeZone", "UTC");
        body.put("recurrence", "none");
        body.put("reminderMinutes", null);
        body.put("online", false);
        body.put("attendeeIds", List.of());
        return body;
    }

    private JsonNode create(Person who, Map<String, Object> body) {
        var res = who.client().post("/api/calendar/events", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private List<JsonNode> list(Person who, Instant from, Instant to) {
        var res = who.client().get("/api/calendar/events?from=" + iso(from) + "&to=" + iso(to));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var items = new ArrayList<JsonNode>();
        res.json().forEach(items::add);
        return items;
    }

    private JsonNode availability(Person viewer, Person of) {
        var res = viewer.client().get("/api/calendar/availability/" + of.id());
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json();
    }

    private String meeting(Person organizer, Instant start, Duration length, Person... invitees) {
        var body = body("event", "评审", start, start.plus(length), false);
        body.put("attendeeIds", java.util.Arrays.stream(invitees).map(Person::id).toList());
        return create(organizer, body).path("eventId").asString();
    }

    private JsonNode attendee(Person viewer, String eventId, Person who) {
        var res = viewer.client().get("/api/calendar/events/" + eventId);
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        for (var a : res.json().path("attendees")) {
            if (a.path("userId").asString().equals(who.id())) {
                return a;
            }
        }
        throw new AssertionError("not an attendee");
    }

    @Test
    void aTaskIsPrivateAndEachOccurrenceIsTickedOnItsOwn() {
        var ann = person("Ann");
        var ben = person("Ben");
        var day = today().plusDays(1);
        var body = body("task", "交周报", midnight(day).plus(Duration.ofHours(17)),
            midnight(day).plus(Duration.ofHours(17).plusMinutes(30)), false);
        body.put("recurrence", "daily");
        var task = create(ann, body);
        assertThat(task.path("kind").asString()).isEqualTo("task");
        assertThat(task.path("done").asBoolean()).isFalse();
        var id = task.path("eventId").asString();

        var first = list(ann, midnight(day), midnight(day.plusDays(2)));
        assertThat(first).hasSize(2);
        var tick = ann.client().put("/api/calendar/events/" + id + "/done",
            Map.of("occurrenceStart", first.getFirst().path("start").asString(), "done", true));
        assertThat(tick.status()).as(tick.body()).isEqualTo(204);
        var after = list(ann, midnight(day), midnight(day.plusDays(2)));
        assertThat(after.stream().map(e -> e.path("done").asBoolean())).containsExactly(true, false);

        // 取消打勾
        ann.client().put("/api/calendar/events/" + id + "/done",
            Map.of("occurrenceStart", first.getFirst().path("start").asString(), "done", false));
        assertThat(list(ann, midnight(day), midnight(day.plusDays(1))).getFirst().path("done").asBoolean()).isFalse();

        // 不存在的那一次、别人、不是任务的都不行
        var wrong = ann.client().put("/api/calendar/events/" + id + "/done",
            Map.of("occurrenceStart", iso(midnight(day).plus(Duration.ofHours(3))), "done", true));
        assertThat(wrong.status()).isEqualTo(400);
        assertThat(ben.client().put("/api/calendar/events/" + id + "/done",
            Map.of("occurrenceStart", first.getFirst().path("start").asString(), "done", true)).status()).isEqualTo(404);
        assertThat(list(ben, midnight(day), midnight(day.plusDays(2)))).isEmpty();
        var meeting = meeting(ann, midnight(day).plus(Duration.ofHours(10)), Duration.ofHours(1));
        assertThat(ann.client().put("/api/calendar/events/" + meeting + "/done",
            Map.of("occurrenceStart", iso(midnight(day).plus(Duration.ofHours(10))), "done", true)).status()).isEqualTo(400);

        // 任务不能请人
        var withPeople = body("task", "一起做", midnight(day), midnight(day.plusDays(1)), true);
        withPeople.put("attendeeIds", List.of(ben.id()));
        var rejected = ann.client().post("/api/calendar/events", withPeople);
        assertThat(rejected.status()).isEqualTo(400);
        assertThat(rejected.body()).contains("attendeeIds");
    }

    @Test
    void aBirthdayIsAllDayAndComesBackEveryYear() {
        var ann = person("Ann");
        var day = today().plusDays(3);
        var birthday = create(ann, body("birthday", "王芳的生日", midnight(day), midnight(day.plusDays(1)), true));
        assertThat(birthday.path("recurrence").asString()).isEqualTo("yearly");
        var nextYear = day.plusYears(1);
        var listed = list(ann, midnight(nextYear.minusDays(1)), midnight(nextYear.plusDays(2)));
        assertThat(listed).hasSize(1);
        assertThat(listed.getFirst().path("start").asString()).isEqualTo(iso(midnight(nextYear)));

        var timed = ann.client().post("/api/calendar/events",
            body("birthday", "生日", midnight(day).plus(Duration.ofHours(9)), midnight(day).plus(Duration.ofHours(10)), false));
        assertThat(timed.status()).isEqualTo(400);
        assertThat(timed.body()).contains("allDay");
        var twoDays = ann.client().post("/api/calendar/events",
            body("birthday", "生日", midnight(day), midnight(day.plusDays(2)), true));
        assertThat(twoDays.status()).isEqualTo(400);
    }

    @Test
    void aWorkingLocationNeedsAPlaceAndShowsOnTheProfileCard() {
        var ann = person("Ann");
        var ben = person("Ben");
        var today = today();
        var other = body("working_location", "", midnight(today), midnight(today.plusDays(1)), true);
        other.put("locationKind", "other");
        var noName = ann.client().post("/api/calendar/events", other);
        assertThat(noName.status()).isEqualTo(400);
        assertThat(noName.body()).contains("locationName");

        var home = body("working_location", "", midnight(today), midnight(today.plusDays(1)), true);
        home.put("locationKind", "home");
        home.put("recurrence", "daily");
        var created = create(ann, home);
        assertThat(created.path("locationKind").asString()).isEqualTo("home");
        assertThat(created.path("title").asString()).isEqualTo("home");

        var card = availability(ben, ann);
        assertThat(card.path("locationKind").asString()).isEqualTo("home");
        // 工作地点不算忙
        assertThat(card.path("busyUntil").isNull()).isTrue();
        assertThat(list(ben, midnight(today), midnight(today.plusDays(1)))).isEmpty();
    }

    @Test
    void outOfOfficeIsBusyAndDeclinesNewAndExistingMeetingsWithTheMessage() {
        var ann = person("Ann");
        var ben = person("Ben");
        var tomorrow = today().plusDays(1);
        // 外出之前就收到的会
        var before = meeting(ben, midnight(tomorrow).plus(Duration.ofHours(10)), Duration.ofHours(1), ann);
        var weekly = body("event", "周会", midnight(tomorrow).plus(Duration.ofHours(14)),
            midnight(tomorrow).plus(Duration.ofHours(15)), false);
        weekly.put("recurrence", "weekly");
        weekly.put("attendeeIds", List.of(ann.id()));
        var recurring = create(ben, weekly).path("eventId").asString();

        var away = body("out_of_office", "休假", now().minus(Duration.ofHours(1)), midnight(tomorrow.plusDays(20)), false);
        away.put("autoDecline", true);
        away.put("declineMessage", "休假中，12月30日回来");
        var created = create(ann, away);
        assertThat(created.path("autoDecline").asBoolean()).isTrue();

        // 已有的不重复的会拒掉，附上那句话；重复的会不动
        assertThat(attendee(ben, before, ann).path("response").asString()).isEqualTo("declined");
        assertThat(attendee(ben, before, ann).path("comment").asString()).isEqualTo("休假中，12月30日回来");
        assertThat(attendee(ben, recurring, ann).path("response").asString()).isEqualTo("pending");

        // 新的邀请也自动拒绝
        var later = meeting(ben, midnight(tomorrow.plusDays(2)).plus(Duration.ofHours(9)), Duration.ofHours(1), ann);
        assertThat(attendee(ben, later, ann).path("response").asString()).isEqualTo("declined");
        // 自己再回「参加」可以，那句话就没了
        var accept = ann.client().put("/api/calendar/events/" + later + "/response", Map.of("response", "accepted"));
        assertThat(accept.status()).isEqualTo(204);
        assertThat(attendee(ben, later, ann).path("comment").isNull()).isTrue();

        // 资料卡上：外出到什么时候，算忙
        var card = availability(ben, ann);
        assertThat(card.path("outOfOfficeUntil").asString()).isEqualTo(iso(midnight(tomorrow.plusDays(20))));
        assertThat(card.path("busyUntil").isNull()).isFalse();

        // 外出可以长于 14 天，但不超过 92 天；一般的事件还是 14 天
        var tooLong = ann.client().post("/api/calendar/events",
            body("out_of_office", "太长", midnight(tomorrow), midnight(tomorrow.plusDays(93)), true));
        assertThat(tooLong.status()).isEqualTo(400);
        var longEvent = ann.client().post("/api/calendar/events",
            body("event", "长会", midnight(tomorrow), midnight(tomorrow.plusDays(20)), true));
        assertThat(longEvent.status()).isEqualTo(400);
    }

    @Test
    void focusTimeIsBusyButOnlyDeclinesWhenAsked() {
        var ann = person("Ann");
        var ben = person("Ben");
        var focus = body("focus", "写方案", now().minus(Duration.ofMinutes(30)), now().plus(Duration.ofHours(2)), false);
        create(ann, focus);
        var card = availability(ben, ann);
        assertThat(card.path("focusUntil").asString()).isEqualTo(iso(now().plus(Duration.ofHours(2))));
        assertThat(card.path("busyUntil").isNull()).isFalse();
        assertThat(card.path("outOfOfficeUntil").isNull()).isTrue();

        // 没开自动拒绝：邀请照常待回复
        var meeting = meeting(ben, now().plus(Duration.ofHours(1)), Duration.ofMinutes(30), ann);
        assertThat(attendee(ben, meeting, ann).path("response").asString()).isEqualTo("pending");
    }

    @Test
    void onlyAnEventHasPeopleAConversationOrACall_andTheKindNeverChanges() {
        var ann = person("Ann");
        var day = today().plusDays(1);
        var unknown = ann.client().post("/api/calendar/events", body("party", "派对", midnight(day), midnight(day.plusDays(1)), true));
        assertThat(unknown.status()).isEqualTo(400);
        assertThat(unknown.body()).contains("kind");
        var online = body("focus", "专注", midnight(day).plus(Duration.ofHours(9)), midnight(day).plus(Duration.ofHours(10)), false);
        online.put("online", true);
        assertThat(ann.client().post("/api/calendar/events", online).status()).isEqualTo(400);

        // 改的时候种类不变（请求里写别的也不管）
        var task = create(ann, body("task", "买咖啡", midnight(day), midnight(day.plusDays(1)), true));
        var change = body("event", "买咖啡豆", midnight(day), midnight(day.plusDays(1)), true);
        var updated = ann.client().put("/api/calendar/events/" + task.path("eventId").asString(), change);
        assertThat(updated.status()).as(updated.body()).isEqualTo(200);
        assertThat(updated.json().path("kind").asString()).isEqualTo("task");
        assertThat(updated.json().path("title").asString()).isEqualTo("买咖啡豆");
    }
}
