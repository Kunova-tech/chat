package app.chat.calendar.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.RecordingNativePushSender;
import app.chat.support.StompTestClient;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

/** 日历：建、改、取消、回复，谁看得到，会话成员，线上会议，实时推送，到点提醒 */
class CalendarFlowTests extends IntegrationTest {

    record Person(ApiClient client, String id) {
    }

    @Autowired
    private CalendarService calendar;

    @Autowired
    private RecordingNativePushSender native_;

    @Autowired
    private JdbcClient jdbc;

    private Person person(String name) {
        var client = signedUp(uniqueEmail(name.toLowerCase()), name);
        return new Person(client, idOf(client));
    }

    /** 时钟停着，所以「现在」可以直接用 */
    private Instant now() {
        return clock.instant();
    }

    private static String iso(Instant at) {
        return DateTimeFormatter.ISO_INSTANT.format(at);
    }

    private Map<String, Object> body(String title, Instant start, Duration length) {
        var body = new HashMap<String, Object>();
        body.put("title", title);
        body.put("start", iso(start));
        body.put("end", iso(start.plus(length)));
        body.put("allDay", false);
        body.put("timeZone", "UTC");
        body.put("recurrence", "none");
        body.put("reminderMinutes", null);
        body.put("online", false);
        body.put("attendeeIds", List.of());
        return body;
    }

    private Map<String, Object> body(String title) {
        return body(title, now().plus(Duration.ofDays(1)), Duration.ofHours(1));
    }

    private String create(Person who, Map<String, Object> body) {
        var res = who.client().post("/api/calendar/events", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("eventId").asString();
    }

    private ApiClient.Response get(Person who, String id) {
        return who.client().get("/api/calendar/events/" + id);
    }

    private List<String> listedTitles(Person who) {
        var res = who.client().get("/api/calendar/events?from=" + iso(now()) + "&to=" + iso(now().plus(Duration.ofDays(30))));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var titles = new java.util.ArrayList<String>();
        res.json().forEach(e -> titles.add(e.path("title").asString()));
        return titles;
    }

    private String chat(Person from, Person... others) {
        var res = from.client().post("/api/chats", Map.of("userIds", Arrays.stream(others).map(Person::id).toList()));
        assertThat(res.status()).as(res.body()).isIn(200, 201);
        return res.json().path("id").asString();
    }

    private static ApiClient.Response respond(Person who, String id, String response) {
        return who.client().put("/api/calendar/events/" + id + "/response", Map.of("response", response));
    }

    // ---- 建和查 ----

    @Test
    void createReturnsTheEventAndOnlyTheOrganizerSeesAPrivateOne() {
        var ann = person("Ann");
        var bob = person("Bob");
        var req = body("交报表", now().plus(Duration.ofDays(1)), Duration.ofHours(1));
        req.put("notes", "下午 3 点");
        req.put("reminderMinutes", 15);
        var res = ann.client().post("/api/calendar/events", req);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var json = res.json();
        assertThat(json.path("title").asString()).isEqualTo("交报表");
        assertThat(json.path("notes").asString()).isEqualTo("下午 3 点");
        assertThat(json.path("myResponse").asString()).isEqualTo("organizer");
        assertThat(json.path("canEdit").asBoolean()).isTrue();
        assertThat(json.path("organizer").path("id").asString()).isEqualTo(ann.id());
        assertThat(json.path("reminderMinutes").asInt()).isEqualTo(15);
        assertThat(json.path("conversation").isNull()).isTrue();
        assertThat(json.path("attendees")).isEmpty();
        var id = json.path("eventId").asString();

        assertThat(listedTitles(ann)).containsExactly("交报表");
        assertThat(listedTitles(bob)).isEmpty();
        assertThat(get(bob, id).status()).isEqualTo(404);
        assertThat(get(ann, id).status()).isEqualTo(200);
        assertThat(get(ann, UUID.randomUUID().toString()).status()).isEqualTo(404);
    }

    @Test
    void listIsSortedExpandsRecurrenceAndLimitsTheRange() {
        var ann = person("Ann");
        var start = now().plus(Duration.ofDays(2)).truncatedTo(ChronoUnit.HOURS);
        create(ann, body("late", start.plus(Duration.ofHours(5)), Duration.ofHours(1)));
        create(ann, body("early", start, Duration.ofHours(1)));
        var daily = body("daily", start.plus(Duration.ofHours(2)), Duration.ofHours(1));
        daily.put("recurrence", "daily");
        create(ann, daily);

        var from = start.minus(Duration.ofHours(1));
        var res = ann.client().get("/api/calendar/events?from=" + iso(from) + "&to=" + iso(from.plus(Duration.ofDays(3))));
        assertThat(res.status()).isEqualTo(200);
        var titles = new java.util.ArrayList<String>();
        res.json().forEach(e -> titles.add(e.path("title").asString()));
        assertThat(titles).containsExactly("early", "daily", "late", "daily", "daily");

        var tooLong = ann.client().get("/api/calendar/events?from=" + iso(from) + "&to=" + iso(from.plus(Duration.ofDays(63))));
        assertThat(tooLong.status()).isEqualTo(400);
        assertThat(ann.client().get("/api/calendar/events?from=" + iso(from) + "&to=" + iso(from.plus(Duration.ofDays(62))))
            .status()).isEqualTo(200);
        var backwards = ann.client().get("/api/calendar/events?from=" + iso(from) + "&to=" + iso(from.minusSeconds(1)));
        assertThat(backwards.status()).isEqualTo(400);
    }

    @Test
    void invalidInputIsRejectedWithTheFieldName() {
        var ann = person("Ann");
        var blank = body("   ");
        assertThat(ann.client().post("/api/calendar/events", blank).json().path("fields").path("title").asString())
            .isEqualTo("required");
        var longTitle = body("x".repeat(201));
        assertThat(ann.client().post("/api/calendar/events", longTitle).status()).isEqualTo(400);
        var longNotes = body("ok");
        longNotes.put("notes", "x".repeat(4001));
        assertThat(ann.client().post("/api/calendar/events", longNotes).json().path("fields").path("notes").asString())
            .isEqualTo("length");
        var backwards = body("ok");
        backwards.put("end", backwards.get("start"));
        assertThat(ann.client().post("/api/calendar/events", backwards).json().path("fields").path("end").asString())
            .isEqualTo("before_start");
        var tooLong = body("ok", now().plus(Duration.ofDays(1)), Duration.ofDays(15));
        assertThat(ann.client().post("/api/calendar/events", tooLong).json().path("fields").path("end").asString())
            .isEqualTo("too_long");
        var zone = body("ok");
        zone.put("timeZone", "Mars/Base");
        assertThat(ann.client().post("/api/calendar/events", zone).json().path("fields").path("timeZone").asString())
            .isEqualTo("invalid");
        var recurrence = body("ok");
        recurrence.put("recurrence", "hourly");
        assertThat(ann.client().post("/api/calendar/events", recurrence).status()).isEqualTo(400);
        var reminder = body("ok");
        reminder.put("reminderMinutes", 7);
        assertThat(ann.client().post("/api/calendar/events", reminder).status()).isEqualTo(400);
        var allDay = body("ok");
        allDay.put("allDay", true);
        assertThat(ann.client().post("/api/calendar/events", allDay).json().path("fields").path("start").asString())
            .isEqualTo("not_whole_day");
        var stranger = body("ok");
        stranger.put("attendeeIds", List.of(UUID.randomUUID().toString()));
        var res = ann.client().post("/api/calendar/events", stranger);
        assertThat(res.status()).isEqualTo(400);
        assertThat(res.json().path("fields").path("attendeeIds").asString()).isEqualTo("unknown_user");
    }

    @Test
    void anAllDayEventCoversWholeLocalDays() {
        var ann = person("Ann");
        var req = body("休假");
        req.put("allDay", true);
        req.put("timeZone", "Asia/Shanghai");
        req.put("start", "2030-05-01T16:00:00Z"); // 上海 5 月 2 日 0 点
        req.put("end", "2030-05-03T16:00:00Z");
        var id = create(ann, req);
        assertThat(get(ann, id).json().path("allDay").asBoolean()).isTrue();
    }

    // ---- 邀请、回复、权限 ----

    @Test
    void invitedPeopleSeeItAndReplyAndOnlyTheOrganizerCanChangeIt() {
        var ann = person("Ann");
        var bob = person("Bob");
        var cy = person("Cy");
        var req = body("评审会");
        req.put("attendeeIds", List.of(bob.id()));
        var id = create(ann, req);

        assertThat(listedTitles(bob)).containsExactly("评审会");
        var seen = get(bob, id).json();
        assertThat(seen.path("myResponse").asString()).isEqualTo("pending");
        assertThat(seen.path("canEdit").asBoolean()).isFalse();
        assertThat(seen.path("attendees").get(0).path("userId").asString()).isEqualTo(bob.id());
        assertThat(seen.path("attendees").get(0).path("displayName").asString()).isEqualTo("Bob");
        assertThat(seen.path("attendees").get(0).path("response").asString()).isEqualTo("pending");

        // 看得到但不能改：403；看不到：404
        assertThat(bob.client().put("/api/calendar/events/" + id, body("改名")).status()).isEqualTo(403);
        assertThat(bob.client().delete("/api/calendar/events/" + id).status()).isEqualTo(403);
        assertThat(cy.client().put("/api/calendar/events/" + id, body("改名")).status()).isEqualTo(404);
        assertThat(cy.client().delete("/api/calendar/events/" + id).status()).isEqualTo(404);
        assertThat(respond(cy, id, "accepted").status()).isEqualTo(404);
        // 组织者不用回复自己的事件
        assertThat(respond(ann, id, "accepted").status()).isEqualTo(403);
        assertThat(respond(bob, id, "maybe").status()).isEqualTo(400);

        assertThat(respond(bob, id, "accepted").status()).isEqualTo(204);
        assertThat(get(bob, id).json().path("myResponse").asString()).isEqualTo("accepted");
        assertThat(get(ann, id).json().path("attendees").get(0).path("response").asString()).isEqualTo("accepted");
        assertThat(respond(bob, id, "declined").status()).isEqualTo(204);
        assertThat(get(ann, id).json().path("attendees").get(0).path("response").asString()).isEqualTo("declined");
    }

    @Test
    void updatingChangesTheWholeSeriesAndRemovesUninvitedPeople() {
        var ann = person("Ann");
        var bob = person("Bob");
        var cy = person("Cy");
        var req = body("周会");
        req.put("recurrence", "weekly");
        req.put("attendeeIds", List.of(bob.id(), cy.id()));
        var id = create(ann, req);
        respond(bob, id, "accepted");

        var change = body("周会（新）", now().plus(Duration.ofDays(1)), Duration.ofHours(2));
        change.put("recurrence", "weekly");
        change.put("attendeeIds", List.of(bob.id()));
        var res = ann.client().put("/api/calendar/events/" + id, change);
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("title").asString()).isEqualTo("周会（新）");
        assertThat(get(cy, id).status()).isEqualTo(404);
        assertThat(listedTitles(cy)).isEmpty();
        // 时间没变，bob 的回复还在（上面改了时长，他要重新回复一次）
        respond(bob, id, "accepted");
        var same = body("周会（新）", Instant.parse(res.json().path("start").asString()), Duration.ofHours(2));
        same.put("recurrence", "weekly");
        same.put("attendeeIds", List.of(bob.id()));
        ann.client().put("/api/calendar/events/" + id, same);
        assertThat(get(bob, id).json().path("myResponse").asString()).isEqualTo("accepted");
        // 改了时间，大家重新回复
        var moved = body("周会（新）", Instant.parse(res.json().path("start").asString()).plus(Duration.ofHours(3)),
            Duration.ofHours(2));
        moved.put("recurrence", "weekly");
        moved.put("attendeeIds", List.of(bob.id()));
        ann.client().put("/api/calendar/events/" + id, moved);
        assertThat(get(bob, id).json().path("myResponse").asString()).isEqualTo("pending");
    }

    @Test
    void cancellingRemovesItForEveryone() {
        var ann = person("Ann");
        var bob = person("Bob");
        var req = body("取消我");
        req.put("attendeeIds", List.of(bob.id()));
        var id = create(ann, req);
        assertThat(ann.client().delete("/api/calendar/events/" + id).status()).isEqualTo(204);
        assertThat(get(ann, id).status()).isEqualTo(404);
        assertThat(get(bob, id).status()).isEqualTo(404);
        assertThat(ann.client().delete("/api/calendar/events/" + id).status()).isEqualTo(404);
    }

    // ---- 会话 ----

    @Test
    void membersOfTheConversationSeeItAndAnswerOnTheirOwn() {
        var ann = person("Ann");
        var bob = person("Bob");
        var cy = person("Cy");
        var chat = chat(ann, bob);
        var req = body("一起吃饭");
        req.put("conversationId", chat);
        var created = ann.client().post("/api/calendar/events", req);
        assertThat(created.status()).as(created.body()).isEqualTo(201);
        var id = created.json().path("eventId").asString();
        assertThat(created.json().path("conversation").path("id").asString()).isEqualTo(chat);
        assertThat(created.json().path("conversation").path("kind").asString()).isEqualTo("dm");
        // 聊天里没回复的成员也列在参加者里（待回复）
        assertThat(created.json().path("attendees").get(0).path("userId").asString()).isEqualTo(bob.id());

        assertThat(listedTitles(bob)).containsExactly("一起吃饭");
        // 聊天里留了一张会议卡片（系统消息，发送人是组织者，带事件 id 和标题）
        var messages = bob.client().get("/api/conversations/" + chat + "/messages").json().path("messages");
        var card = messages.get(messages.size() - 1);
        assertThat(card.path("senderId").asString()).isEqualTo(ann.id());
        assertThat(card.path("systemEvent").path("type").asString()).isEqualTo("meeting_scheduled");
        assertThat(card.path("systemEvent").path("meeting").path("eventId").asString()).isEqualTo(id);
        assertThat(card.path("systemEvent").path("meeting").path("title").asString()).isEqualTo("一起吃饭");
        assertThat(get(bob, id).json().path("myResponse").asString()).isEqualTo("pending");
        assertThat(get(cy, id).status()).isEqualTo(404);
        assertThat(respond(cy, id, "accepted").status()).isEqualTo(404);

        assertThat(respond(bob, id, "declined").status()).isEqualTo(204);
        assertThat(get(bob, id).json().path("myResponse").asString()).isEqualTo("declined");
        assertThat(get(ann, id).json().path("attendees").get(0).path("response").asString()).isEqualTo("declined");
        // bob 改变主意之前，他自己的行不算「被邀请」，改邀请名单不会动它
        var change = body("一起吃饭");
        change.put("conversationId", chat);
        assertThat(ann.client().put("/api/calendar/events/" + id, change).status()).isEqualTo(200);
        assertThat(get(bob, id).json().path("myResponse").asString()).isEqualTo("declined");
    }

    @Test
    void sayingWhoWasInvitedKeepsChatMembersOutOfTheInviteListWhenTheTitleChanges() {
        var ann = person("Ann");
        var bob = person("Bob");
        var cy = person("Cy");
        var chat = chat(ann, bob, cy);
        var req = body("评审");
        req.put("conversationId", chat);
        req.put("attendeeIds", List.of(cy.id()));
        var id = create(ann, req);

        // 小群的成员都列出来，但说清楚谁是单独邀请的
        var invited = new java.util.ArrayList<String>();
        var listed = new java.util.ArrayList<String>();
        get(ann, id).json().path("attendees").forEach(a -> {
            listed.add(a.path("userId").asString());
            if (a.path("invited").asBoolean()) {
                invited.add(a.path("userId").asString());
            }
        });
        assertThat(listed).containsExactlyInAnyOrder(bob.id(), cy.id());
        assertThat(invited).containsExactly(cy.id());

        // 只改标题，把 invited 的写回去：退群以后没单独邀请的看不到，单独邀请的还看得到
        var change = new HashMap<>(req);
        change.put("title", "评审（改）");
        change.put("attendeeIds", invited);
        assertThat(ann.client().put("/api/calendar/events/" + id, change).status()).isEqualTo(200);
        jdbc.sql("DELETE FROM conversation_members WHERE conversation_id = :c AND user_id <> :u")
            .param("c", UUID.fromString(chat)).param("u", UUID.fromString(ann.id())).update();
        assertThat(get(bob, id).status()).isEqualTo(404);
        assertThat(get(cy, id).status()).isEqualTo(200);
    }

    @Test
    void whoLeftTheConversationNoLongerSeesItsEvents() {
        var lead = person("Lead");
        var bob = person("Bob");
        var team = createTeam("Cal team", lead.client(), bob.client());
        var channel = defaultChannel(lead, team);
        var req = body("频道会议");
        req.put("conversationId", channel);
        var id = create(lead, req);
        assertThat(get(bob, id).status()).isEqualTo(200);
        assertThat(get(bob, id).json().path("conversation").path("kind").asString()).isEqualTo("channel");
        assertThat(get(bob, id).json().path("conversation").path("teamId").asString()).isEqualTo(team);
        respond(bob, id, "accepted");

        jdbc.sql("DELETE FROM conversation_members WHERE conversation_id = :c AND user_id = :u")
            .param("c", UUID.fromString(channel)).param("u", UUID.fromString(bob.id())).update();
        assertThat(get(bob, id).status()).isEqualTo(404);
        assertThat(listedTitles(bob)).isEmpty();
    }

    @Test
    void theOrganizerMustBeInTheConversation() {
        var ann = person("Ann");
        var bob = person("Bob");
        var cy = person("Cy");
        var chat = chat(bob, cy);
        var req = body("偷偷加");
        req.put("conversationId", chat);
        assertThat(ann.client().post("/api/calendar/events", req).status()).isEqualTo(404);
        assertThat(ann.client().post("/api/calendar/events",
            Map.of("title", "x")).status()).isEqualTo(400);
    }

    @Test
    void anOnlineMeetingNeedsAConversation() {
        var ann = person("Ann");
        var bob = person("Bob");
        var req = body("线上会议");
        req.put("online", true);
        var res = ann.client().post("/api/calendar/events", req);
        assertThat(res.status()).isEqualTo(400);
        assertThat(res.code()).isEqualTo("online_needs_conversation");
        req.put("conversationId", chat(ann, bob));
        var ok = ann.client().post("/api/calendar/events", req);
        assertThat(ok.status()).as(ok.body()).isEqualTo(201);
        assertThat(ok.json().path("online").asBoolean()).isTrue();
    }

    private String defaultChannel(Person leader, String team) {
        for (var c : leader.client().get("/api/teams/" + team + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                return c.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    // ---- 实时推送 ----

    @Test
    void everyoneAffectedIsToldToRefresh() throws Exception {
        var ann = person("Ann");
        var bob = person("Bob");
        var cy = person("Cy");
        var dee = person("Dee");
        try (var bobSocket = StompTestClient.connect(port, bob.client());
             var cySocket = StompTestClient.connect(port, cy.client());
             var deeSocket = StompTestClient.connect(port, dee.client())) {
            var req = body("推送");
            req.put("attendeeIds", List.of(bob.id(), cy.id()));
            var id = create(ann, req);
            for (var socket : List.of(bobSocket, cySocket)) {
                var event = socket.await(e -> "calendar.changed".equals(e.path("type").asString()));
                assertThat(event).isNotNull();
                assertThat(event.path("data").path("eventId").asString()).isEqualTo(id);
            }

            // 改名单：被去掉的 cy 也要收到（好让他的日历里把它去掉）
            bobSocket.drain();
            cySocket.drain();
            var change = body("推送");
            change.put("attendeeIds", List.of(bob.id()));
            ann.client().put("/api/calendar/events/" + id, change);
            assertThat(cySocket.await("calendar.changed")).isNotNull();
            assertThat(bobSocket.await("calendar.changed")).isNotNull();

            // 回复：组织者看到
            try (var annSocket = StompTestClient.connect(port, ann.client())) {
                respond(bob, id, "accepted");
                var seen = annSocket.await("calendar.changed");
                assertThat(seen).isNotNull();
                assertThat(seen.path("data").path("eventId").asString()).isEqualTo(id);
            }

            // 取消
            bobSocket.drain();
            ann.client().delete("/api/calendar/events/" + id);
            assertThat(bobSocket.await("calendar.changed")).isNotNull();
            // 和事件没关系的人什么都收不到
            assertThat(deeSocket.await(e -> "calendar.changed".equals(e.path("type").asString()), 300)).isNull();
        }
    }

    // ---- 提醒 ----

    private String device(Person who) {
        var token = "fcm-" + UUID.randomUUID();
        var res = who.client().post("/api/notifications/devices", Map.of("provider", "fcm", "token", token,
            "appVersion", "0.1.0"));
        assertThat(res.status()).isEqualTo(204);
        return token;
    }

    private Instant nextReminder(String id) {
        return jdbc.sql("SELECT next_reminder_at FROM calendar_events WHERE id = :id").param("id", UUID.fromString(id))
            .query(java.time.OffsetDateTime.class).optional().map(java.time.OffsetDateTime::toInstant).orElse(null);
    }

    @Test
    void theReminderGoesToTheOrganizerAndInviteesAtTheRightTime() {
        var ann = person("Ann");
        var bob = person("Bob");
        var annDevice = device(ann);
        var bobDevice = device(bob);
        var start = now().plus(Duration.ofMinutes(20));
        var req = body("站会", start, Duration.ofMinutes(30));
        req.put("reminderMinutes", 15);
        req.put("attendeeIds", List.of(bob.id()));
        var id = create(ann, req);
        assertThat(nextReminder(id)).isEqualTo(start.minus(Duration.ofMinutes(15)));

        // 还没到点
        clock.advance(Duration.ofMinutes(4));
        assertThat(calendar.remindDue()).isZero();

        clock.advance(Duration.ofMinutes(1));
        assertThat(calendar.remindDue()).isEqualTo(1);
        for (var token : List.of(annDevice, bobDevice)) {
            var sent = native_.await(token, 1).getFirst();
            assertThat(sent.push().data().get("title")).isEqualTo("站会");
            assertThat(sent.push().data().get("body")).isEqualTo("15 分钟后开始");
            assertThat(sent.push().data().get("url")).isEqualTo("/calendar?event=" + id);
            assertThat(sent.push().data().get("startsAt")).isEqualTo(iso(start));
        }
        // 一次性事件发完就没有下一次了，再跑不会重复发
        assertThat(nextReminder(id)).isNull();
        assertThat(calendar.remindDue()).isZero();
    }

    @Test
    void aRecurringEventAdvancesToTheNextOccurrence() {
        var ann = person("Ann");
        var device = device(ann);
        var start = now().plus(Duration.ofMinutes(20));
        var req = body("每日", start, Duration.ofMinutes(30));
        req.put("recurrence", "daily");
        req.put("reminderMinutes", 5);
        var id = create(ann, req);
        clock.advance(Duration.ofMinutes(15));
        assertThat(calendar.remindDue()).isEqualTo(1);
        native_.await(device, 1);
        assertThat(nextReminder(id)).isEqualTo(start.plus(Duration.ofDays(1)).minus(Duration.ofMinutes(5)));
        assertThat(native_.to(device).getFirst().push().data().get("body")).isEqualTo("5 分钟后开始");
    }

    /** 打了勾的那一次不提醒，下一次照常；提醒之前取消打勾就还提醒 */
    @Test
    void aFinishedTaskIsNotRemindedButItsNextOccurrenceIs() {
        var ann = person("Ann");
        var start = now().plus(Duration.ofMinutes(20));
        var req = body("交周报", start, Duration.ofMinutes(30));
        req.put("kind", "task");
        req.put("recurrence", "daily");
        req.put("reminderMinutes", 15);
        var id = create(ann, req);
        done(ann, id, start, true);
        clock.advance(Duration.ofMinutes(5));
        assertThat(calendar.remindDue()).isZero();
        var next = start.plus(Duration.ofDays(1));
        assertThat(nextReminder(id)).isEqualTo(next.minus(Duration.ofMinutes(15)));

        clock.advance(Duration.ofDays(1));
        assertThat(calendar.remindDue()).isEqualTo(1);

        var third = next.plus(Duration.ofDays(1));
        done(ann, id, third, true);
        done(ann, id, third, false);
        clock.advance(Duration.ofDays(1));
        assertThat(calendar.remindDue()).isEqualTo(1);
    }

    private static void done(Person who, String id, Instant occurrence, boolean done) {
        assertThat(who.client().put("/api/calendar/events/" + id + "/done",
            Map.of("occurrenceStart", iso(occurrence), "done", done)).status()).isEqualTo(204);
    }

    @Test
    void aReminderMoreThanTenMinutesLateIsSkippedButTheNextOneIsKept() {
        var ann = person("Ann");
        var device = device(ann);
        var start = now().plus(Duration.ofHours(1));
        var req = body("错过", start, Duration.ofMinutes(30));
        req.put("recurrence", "daily");
        req.put("reminderMinutes", 0);
        var id = create(ann, req);
        // 服务停了一阵：到点后过了 11 分钟才跑
        clock.advance(Duration.ofMinutes(71));
        assertThat(calendar.remindDue()).isZero();
        assertThat(native_.to(device)).isEmpty();
        assertThat(nextReminder(id)).isEqualTo(start.plus(Duration.ofDays(1)));

        var once = body("错过一次", now().plus(Duration.ofHours(1)), Duration.ofMinutes(30));
        once.put("reminderMinutes", 0);
        var onceId = create(ann, once);
        clock.advance(Duration.ofMinutes(71));
        assertThat(calendar.remindDue()).isZero();
        assertThat(nextReminder(onceId)).isNull();
    }

    @Test
    void whoDeclinedIsNotReminded() throws Exception {
        var ann = person("Ann");
        var bob = person("Bob");
        var cy = person("Cy");
        var bobDevice = device(bob);
        var cyDevice = device(cy);
        var chat = chat(ann, bob);
        var req = body("有人不来", now().plus(Duration.ofMinutes(10)), Duration.ofMinutes(30));
        req.put("reminderMinutes", 5);
        req.put("conversationId", chat);
        req.put("attendeeIds", List.of(cy.id()));
        var id = create(ann, req);
        respond(bob, id, "declined");
        respond(cy, id, "declined");
        clock.advance(Duration.ofMinutes(6));
        assertThat(calendar.remindDue()).isEqualTo(1);
        Thread.sleep(500);
        assertThat(native_.to(bobDevice)).isEmpty();
        assertThat(native_.to(cyDevice)).isEmpty();
    }

    @Test
    void conversationMembersAreRemindedUnlessTheyDeclined() {
        var ann = person("Ann");
        var bob = person("Bob");
        var bobDevice = device(bob);
        var chat = chat(ann, bob);
        var req = body("聊天里的会", now().plus(Duration.ofMinutes(10)), Duration.ofMinutes(30));
        req.put("reminderMinutes", 0);
        req.put("conversationId", chat);
        create(ann, req);
        clock.advance(Duration.ofMinutes(10));
        assertThat(calendar.remindDue()).isEqualTo(1);
        assertThat(native_.await(bobDevice, 1).getFirst().push().data().get("body")).isEqualTo("现在开始");
    }

    @Test
    void quietHoursHoldBackReminders() throws Exception {
        var ann = person("Ann");
        var device = device(ann);
        var now = java.time.LocalTime.ofInstant(now(), java.time.ZoneOffset.UTC);
        var format = DateTimeFormatter.ofPattern("HH:mm");
        // 今天全天免打扰（每个星期几都勾上）
        var saved = ann.client().put("/api/notifications/settings", Map.of("quietEnabled", false,
            "quietFrom", now.minusHours(1).format(format), "quietTo", now.plusHours(1).format(format),
            "quietDaysEnabled", true, "quietDays", List.of(1, 2, 3, 4, 5, 6, 7), "timeZone", "UTC"));
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        var req = body("静音", now().plus(Duration.ofMinutes(10)), Duration.ofMinutes(30));
        req.put("reminderMinutes", 5);
        create(ann, req);
        clock.advance(Duration.ofMinutes(6));
        assertThat(calendar.remindDue()).isEqualTo(1);
        Thread.sleep(500);
        assertThat(native_.to(device)).isEmpty();
    }

    @Test
    void theDesktopGetsTheSameReminderOverTheWebSocket() throws Exception {
        var ann = person("Ann");
        try (var socket = StompTestClient.connect(port, ann.client())) {
            var req = body("桌面提醒", now().plus(Duration.ofMinutes(30)), Duration.ofMinutes(30));
            req.put("reminderMinutes", 15);
            var id = create(ann, req);
            clock.advance(Duration.ofMinutes(16));
            calendar.remindDue();
            var event = socket.await("notification");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("title").asString()).isEqualTo("桌面提醒");
            assertThat(event.path("data").path("url").asString()).isEqualTo("/calendar?event=" + id);
            assertThat(event.path("data").path("sound").asString()).isEqualTo("chime");
        }
    }

    @Test
    void editingTheReminderRecomputesTheNextOne() {
        var ann = person("Ann");
        var start = now().plus(Duration.ofHours(2));
        var req = body("改提醒", start, Duration.ofMinutes(30));
        req.put("reminderMinutes", 15);
        var id = create(ann, req);
        assertThat(nextReminder(id)).isEqualTo(start.minus(Duration.ofMinutes(15)));
        req.put("reminderMinutes", 60);
        ann.client().put("/api/calendar/events/" + id, req);
        assertThat(nextReminder(id)).isEqualTo(start.minus(Duration.ofHours(1)));
        req.put("reminderMinutes", null);
        ann.client().put("/api/calendar/events/" + id, req);
        assertThat(nextReminder(id)).isNull();
    }
}
