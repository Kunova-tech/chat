package app.chat.activity.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.conversation.CallRecords;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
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

/** 动态：每种事件产生条目、自己不给自己产生、不是成员看不到、撤回、读到位置自动已读、翻页、清理 */
class ActivityFlowTests extends IntegrationTest {

    record Person(ApiClient client, String id) {
    }

    record Team(String id, String general, Person leader, Person ann, Person bob, Person cat) {
    }

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private ActivityService activity;

    @Autowired
    private ActivityRecorder recorder;

    @Autowired
    private CallRecords callRecords;

    private Person person(String name) {
        var client = signedUp(uniqueEmail(name.toLowerCase()), name);
        return new Person(client, idOf(client));
    }

    private Team team() {
        var leader = person("Lead");
        var ann = person("Ann");
        var bob = person("Bob");
        var cat = person("Cat");
        var id = createTeam("Act", leader.client(), ann.client(), bob.client(), cat.client());
        // 被加进团队的动态不是这些测试要看的
        recorder.settle();
        jdbc.sql("DELETE FROM activity_items WHERE team_id = :t AND kind = 'team_added'").param("t", UUID.fromString(id)).update();
        String general = null;
        for (var c : leader.client().get("/api/teams/" + id + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                general = c.path("id").asString();
            }
        }
        return new Team(id, general, leader, ann, bob, cat);
    }

    private static JsonNode send(Person from, String conversation, String body, List<String> mentions, boolean all,
                                 String replyTo) {
        var request = new HashMap<String, Object>();
        request.put("clientMsgId", UUID.randomUUID().toString());
        request.put("body", body);
        request.put("mentionIds", mentions);
        request.put("mentionsAll", all);
        if (replyTo != null) {
            request.put("replyToId", replyTo);
        }
        var res = from.client().post("/api/conversations/" + conversation + "/messages", request);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    /** 动态是后台线程记的，先等排着的写完再看 */
    private JsonNode items(Person who, String query) {
        recorder.settle();
        var res = who.client().get("/api/activity" + query);
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json();
    }

    private List<JsonNode> list(Person who) {
        return items(who, "").path("items").valueStream().toList();
    }

    private long unread(Person who) {
        recorder.settle();
        return who.client().get("/api/activity/unread-count").json().path("count").asLong();
    }

    @Test
    void aMentionBecomesAnItemWithTheMessageOpening() {
        var t = team();
        var sent = send(t.ann(), t.general(), "  @Bob   看一下\n设计稿 ", List.of(t.bob().id()), false, null);

        var bobItems = list(t.bob());
        assertThat(bobItems).hasSize(1);
        var item = bobItems.getFirst();
        assertThat(item.path("kind").asString()).isEqualTo("mention");
        assertThat(item.path("read").asBoolean()).isFalse();
        assertThat(item.path("actor").path("id").asString()).isEqualTo(t.ann().id());
        assertThat(item.path("actor").path("displayName").asString()).isEqualTo("Ann");
        assertThat(item.path("conversation").path("id").asString()).isEqualTo(t.general());
        assertThat(item.path("conversation").path("type").asString()).isEqualTo("channel");
        assertThat(item.path("conversation").path("teamId").asString()).isEqualTo(t.id());
        assertThat(item.path("message").path("id").asString()).isEqualTo(sent.path("id").asString());
        assertThat(item.path("message").path("seq").asLong()).isEqualTo(sent.path("seq").asLong());
        assertThat(item.path("message").path("preview").asString()).isEqualTo("@Bob 看一下 设计稿");
        assertThat(item.path("message").path("deleted").asBoolean()).isFalse();
        assertThat(unread(t.bob())).isEqualTo(1);
        // 发的人自己、没被提到的人都没有
        assertThat(list(t.ann())).isEmpty();
        assertThat(list(t.cat())).isEmpty();
        assertThat(unread(t.ann())).isZero();
    }

    @Test
    void mentioningYourselfMakesNothing() {
        var t = team();
        send(t.ann(), t.general(), "@Ann 记一下", List.of(t.ann().id()), false, null);
        assertThat(list(t.ann())).isEmpty();
    }

    @Test
    void mentionAllInAChannelReachesEveryoneButTheSender() {
        var t = team();
        send(t.ann(), t.general(), "@所有人 开会了", List.of(), true, null);
        for (var other : List.of(t.bob(), t.cat(), t.leader())) {
            assertThat(list(other)).as("items of %s", other.id()).hasSize(1);
            assertThat(list(other).getFirst().path("kind").asString()).isEqualTo("mention");
        }
        assertThat(list(t.ann())).isEmpty();
    }

    /** 小群里也能 @全部：标成 @ 了所有人，每个人的动态和未读的 @ 都有 */
    @Test
    void mentionAllInAGroupReachesEveryoneButTheSender() {
        var t = team();
        var group = t.ann().client().post("/api/chats", Map.of("userIds", List.of(t.bob().id(), t.cat().id())))
            .json().path("id").asString();
        var sent = send(t.ann(), group, "@全部 开会了", List.of(), true, null);
        assertThat(sent.path("mentionsAll").asBoolean()).isTrue();
        for (var other : List.of(t.bob(), t.cat())) {
            assertThat(list(other)).as("items of %s", other.id()).hasSize(1);
            assertThat(list(other).getFirst().path("kind").asString()).isEqualTo("mention");
            assertThat(other.client().get("/api/conversations/" + group).json().path("mentionCount").asLong()).isEqualTo(1);
        }
        assertThat(list(t.ann())).isEmpty();
    }

    @Test
    void aReplyBecomesAnItemButMentionWinsWhenBoth() {
        var t = team();
        var original = send(t.bob(), t.general(), "我的想法", List.of(), false, null);
        send(t.ann(), t.general(), "同意", List.of(), false, original.path("id").asString());
        var first = list(t.bob());
        assertThat(first).hasSize(1);
        assertThat(first.getFirst().path("kind").asString()).isEqualTo("reply");
        assertThat(first.getFirst().path("message").path("preview").asString()).isEqualTo("同意");

        // 又回复又 @：只记一条，算 @
        send(t.cat(), t.general(), "@Bob 我也同意", List.of(t.bob().id()), false, original.path("id").asString());
        var both = list(t.bob());
        assertThat(both).hasSize(2);
        assertThat(both.getFirst().path("kind").asString()).isEqualTo("mention");
        // 回复自己的消息不记
        send(t.bob(), t.general(), "补充", List.of(), false, original.path("id").asString());
        assertThat(list(t.bob())).hasSize(2);
    }

    @Test
    void aReactionBecomesOneItemPerPersonAndMessageWithTheLatestEmoji() {
        var t = team();
        var message = send(t.ann(), t.general(), "发布了", List.of(), false, null).path("id").asString();
        assertThat(t.bob().client().post("/api/messages/" + message + "/reactions", Map.of("emoji", "👍")).status())
            .isEqualTo(200);
        assertThat(t.cat().client().post("/api/messages/" + message + "/reactions", Map.of("emoji", "🎉")).status())
            .isEqualTo(200);
        // 自己给自己的消息点表情不记
        t.ann().client().post("/api/messages/" + message + "/reactions", Map.of("emoji", "👍"));

        var annItems = list(t.ann());
        assertThat(annItems).hasSize(2);
        assertThat(annItems.getFirst().path("kind").asString()).isEqualTo("reaction");
        // 筛选「回应」只有这两条；「日程邀请」「团队」里没有它们（2026-12 改版的筛选）
        assertThat(items(t.ann(), "?filter=reactions").path("items")).hasSize(2);
        assertThat(items(t.ann(), "?filter=invites").path("items")).isEmpty();
        items(t.ann(), "?filter=teams").path("items")
            .forEach(i -> assertThat(i.path("kind").asString()).isEqualTo("team_added"));
        assertThat(annItems.getFirst().path("emoji").asString()).isEqualTo("🎉");
        assertThat(annItems.getFirst().path("message").path("preview").asString()).isEqualTo("发布了");
        assertThat(unread(t.ann())).isEqualTo(2);

        // 读过之后同一个人又点了别的表情：还是 2 条，最新的换成新表情、重新算未读
        var catItem = annItems.getFirst().path("id").asString();
        assertThat(t.ann().client().post("/api/activity/" + catItem + "/read", Map.of()).status()).isEqualTo(204);
        assertThat(unread(t.ann())).isEqualTo(1);
        t.cat().client().post("/api/messages/" + message + "/reactions", Map.of("emoji", "❤️"));
        var again = list(t.ann());
        assertThat(again).hasSize(2);
        assertThat(again.getFirst().path("emoji").asString()).isEqualTo("❤️");
        assertThat(again.getFirst().path("read").asBoolean()).isFalse();
        assertThat(unread(t.ann())).isEqualTo(2);

        // 取消表情：那条回应跟着消失（取消的不是现在这个表情就不动）
        assertThat(t.cat().client().delete("/api/messages/" + message + "/reactions?emoji=" + enc("🎉")).status())
            .isEqualTo(200);
        assertThat(list(t.ann())).hasSize(2);
        assertThat(t.cat().client().delete("/api/messages/" + message + "/reactions?emoji=" + enc("❤️")).status())
            .isEqualTo(200);
        var left = list(t.ann());
        assertThat(left).hasSize(1);
        assertThat(left.getFirst().path("emoji").asString()).isEqualTo("👍");
        assertThat(unread(t.ann())).isEqualTo(1);
    }

    /** 自己删掉的、清空了的消息，别人再点表情也不冒出动态 */
    @Test
    void reactionsToMessagesIHidOrClearedMakeNoItem() {
        var t = team();
        var chat = t.ann().client().post("/api/chats", Map.of("userIds", List.of(t.bob().id()))).json().path("id").asString();
        var hidden = send(t.ann(), chat, "删掉的", List.of(), false, null).path("id").asString();
        var kept = send(t.ann(), chat, "留着的", List.of(), false, null);
        var hide = t.ann().client().post("/api/messages/hide", Map.of("messageIds", List.of(hidden)));
        assertThat(hide.status()).as(hide.body()).isLessThan(300);

        react(t.bob(), hidden, "👍");
        assertThat(list(t.ann())).isEmpty();
        assertThat(unread(t.ann())).isZero();
        // 没删的照常
        react(t.bob(), kept.path("id").asString(), "👍");
        assertThat(list(t.ann())).hasSize(1);

        var clear = t.ann().client().post("/api/conversations/" + chat + "/clear", Map.of("upToSeq", kept.path("seq").asLong()));
        assertThat(clear.status()).as(clear.body()).isLessThan(300);
        assertThat(list(t.ann())).isEmpty();
        react(t.bob(), kept.path("id").asString(), "🎉");
        assertThat(list(t.ann())).isEmpty();
        assertThat(unread(t.ann())).isZero();
    }

    private static void react(Person who, String message, String emoji) {
        assertThat(who.client().post("/api/messages/" + message + "/reactions", Map.of("emoji", emoji)).status()).isEqualTo(200);
    }

    /** 移出名单再邀请：还是那一条，重新算未读 */
    @Test
    void invitingSomeoneAgainReusesTheirItem() {
        var ann = person("Ann");
        var bob = person("Bob");
        var eventId = ann.client().post("/api/calendar/events", eventBody("周会", List.of(bob.id()))).json()
            .path("eventId").asString();
        var first = list(bob).getFirst().path("id").asString();
        assertThat(bob.client().post("/api/activity/" + first + "/read", Map.of()).status()).isEqualTo(204);

        assertThat(ann.client().put("/api/calendar/events/" + eventId, eventBody("周会", List.of())).status()).isEqualTo(200);
        assertThat(list(bob)).isEmpty();
        assertThat(ann.client().put("/api/calendar/events/" + eventId, eventBody("周会", List.of(bob.id()))).status()).isEqualTo(200);
        var again = list(bob);
        assertThat(again).hasSize(1);
        assertThat(again.getFirst().path("id").asString()).isEqualTo(first);
        assertThat(again.getFirst().path("read").asBoolean()).isFalse();
        assertThat(unread(bob)).isEqualTo(1);
    }

    private static String enc(String text) {
        return java.net.URLEncoder.encode(text, java.nio.charset.StandardCharsets.UTF_8);
    }

    private static String iso(Instant at) {
        return DateTimeFormatter.ISO_INSTANT.format(at);
    }

    private Map<String, Object> eventBody(String title, List<String> attendees) {
        var start = clock.instant().plus(Duration.ofDays(1));
        var body = new HashMap<String, Object>();
        body.put("title", title);
        body.put("start", iso(start));
        body.put("end", iso(start.plus(Duration.ofHours(1))));
        body.put("allDay", false);
        body.put("timeZone", "UTC");
        body.put("recurrence", "none");
        body.put("reminderMinutes", null);
        body.put("online", false);
        body.put("attendeeIds", attendees);
        return body;
    }

    @Test
    void anInvitationBecomesAnItemOnlyForNewlyInvitedPeople() {
        var ann = person("Ann");
        var bob = person("Bob");
        var cat = person("Cat");
        var created = ann.client().post("/api/calendar/events", eventBody("周会", List.of(bob.id())));
        assertThat(created.status()).as(created.body()).isEqualTo(201);
        var eventId = created.json().path("eventId").asString();

        var bobItems = list(bob);
        assertThat(bobItems).hasSize(1);
        var item = bobItems.getFirst();
        assertThat(item.path("kind").asString()).isEqualTo("calendar_invite");
        assertThat(item.path("actor").path("id").asString()).isEqualTo(ann.id());
        assertThat(item.path("event").path("id").asString()).isEqualTo(eventId);
        assertThat(item.path("event").path("title").asString()).isEqualTo("周会");
        assertThat(item.path("event").path("allDay").asBoolean()).isFalse();
        assertThat(list(ann)).isEmpty();

        // 改事件加一个人：只有新加的人多一条，Bob 还是一条
        var updated = ann.client().put("/api/calendar/events/" + eventId, eventBody("周会改名", List.of(bob.id(), cat.id())));
        assertThat(updated.status()).as(updated.body()).isEqualTo(200);
        assertThat(list(bob)).hasSize(1);
        assertThat(list(cat)).hasSize(1);
        // 标题现查：改名后显示新的
        assertThat(list(bob).getFirst().path("event").path("title").asString()).isEqualTo("周会改名");

        // 事件取消了就不显示
        assertThat(ann.client().delete("/api/calendar/events/" + eventId).status()).isEqualTo(204);
        assertThat(list(bob)).isEmpty();
        assertThat(unread(bob)).isZero();
    }

    @Test
    void beingAddedToATeamBecomesAnItemButTheCreatorGetsNone() {
        var boss = companyAdmin();
        var bossId = idOf(boss);
        var ann = person("Ann");
        var bob = person("Bob");
        var created = boss.post("/api/teams", Map.of("name", "新团队 " + UUID.randomUUID().toString().substring(0, 8),
            "memberIds", List.of(ann.id()), "leaderIds", List.of()));
        assertThat(created.status()).as(created.body()).isEqualTo(201);
        var teamId = created.json().path("id").asString();

        var annItems = list(ann);
        assertThat(annItems).hasSize(1);
        assertThat(annItems.getFirst().path("kind").asString()).isEqualTo("team_added");
        assertThat(annItems.getFirst().path("team").path("id").asString()).isEqualTo(teamId);
        assertThat(annItems.getFirst().path("team").path("name").asString()).startsWith("新团队");
        assertThat(items(new Person(boss, bossId), "").path("items")).isEmpty();

        // 以后再加人也记；已经在里面的不重复
        assertThat(boss.post("/api/teams/" + teamId + "/members", Map.of("userIds", List.of(bob.id(), ann.id()),
            "role", "member")).status()).isEqualTo(200);
        assertThat(list(bob)).hasSize(1);
        assertThat(list(ann)).hasSize(1);
    }

    @Test
    void whoCannotSeeTheConversationAnymoreDoesNotSeeTheItem() {
        var t = team();
        send(t.ann(), t.general(), "@Bob 看一下", List.of(t.bob().id()), false, null);
        assertThat(unread(t.bob())).isEqualTo(1);
        var item = list(t.bob()).getFirst().path("id").asString();

        // 管理员把 Bob 移出团队：他不在频道里了，条目不返回，未读数也不算
        var admin = companyAdmin();
        assertThat(admin.delete("/api/teams/" + t.id() + "/members/" + t.bob().id()).status()).isEqualTo(204);
        assertThat(list(t.bob())).isEmpty();
        assertThat(unread(t.bob())).isZero();
        // 别人的条目：404（不管是别人的还是不存在的）
        assertThat(t.cat().client().post("/api/activity/" + item + "/read", Map.of()).status()).isEqualTo(404);
        assertThat(t.cat().client().post("/api/activity/" + UUID.randomUUID() + "/read", Map.of()).status())
            .isEqualTo(404);
    }

    @Test
    void aRetractedMessageShowsAsDeletedWithNoText() {
        var t = team();
        var message = send(t.ann(), t.general(), "秘密内容 @Bob", List.of(t.bob().id()), false, null).path("id").asString();
        assertThat(t.ann().client().delete("/api/messages/" + message).status()).isEqualTo(200);
        var item = list(t.bob()).getFirst();
        assertThat(item.path("message").path("deleted").asBoolean()).isTrue();
        assertThat(item.path("message").path("preview").asString()).isEmpty();
    }

    @Test
    void readingTheConversationMarksMentionsAndRepliesUpToThereAsRead() throws Exception {
        var t = team();
        var first = send(t.ann(), t.general(), "@Bob 一", List.of(t.bob().id()), false, null);
        var second = send(t.ann(), t.general(), "@Bob 二", List.of(t.bob().id()), false, null);
        var reaction = send(t.bob(), t.general(), "我的", List.of(), false, null);
        t.cat().client().post("/api/messages/" + reaction.path("id").asString() + "/reactions", Map.of("emoji", "👍"));
        assertThat(unread(t.bob())).isEqualTo(3);

        try (var socket = StompTestClient.connect(port, t.bob().client())) {
            var seq = first.path("seq").asLong();
            assertThat(t.bob().client().post("/api/conversations/" + t.general() + "/read", Map.of("seq", seq)).status())
                .isEqualTo(204);
            var event = socket.await("activity.read");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("ids")).hasSize(1);
            assertThat(event.path("data").path("unreadCount").asLong()).isEqualTo(2);
        }
        assertThat(unread(t.bob())).isEqualTo(2);
        // 读到第二条：第二条也读了；表情不跟着聊天已读
        t.bob().client().post("/api/conversations/" + t.general() + "/read", Map.of("seq", second.path("seq").asLong()));
        assertThat(unread(t.bob())).isEqualTo(1);
        assertThat(items(t.bob(), "?filter=unread").path("items")).hasSize(1);

        // 看了这个会话：表情（回应）也算读了，别的设备收到 activity.read；别的会话里的回应不动
        var dm = send(t.bob(), t.general(), "再一条", List.of(), false, null);
        t.ann().client().post("/api/messages/" + dm.path("id").asString() + "/reactions", Map.of("emoji", "🎉"));
        assertThat(unread(t.bob())).isEqualTo(2);
        try (var socket = StompTestClient.connect(port, t.bob().client())) {
            assertThat(t.bob().client().post("/api/activity/conversations/" + t.general() + "/read", Map.of()).status())
                .isEqualTo(204);
            var event = socket.await("activity.read");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("ids")).hasSize(2);
            assertThat(event.path("data").path("unreadCount").asLong()).isZero();
        }
        assertThat(unread(t.bob())).isZero();
        // 再看一次、看别人的会话：什么都不变，也是 204
        assertThat(t.bob().client().post("/api/activity/conversations/" + t.general() + "/read", Map.of()).status())
            .isEqualTo(204);
        assertThat(t.cat().client().post("/api/activity/conversations/" + UUID.randomUUID() + "/read", Map.of()).status())
            .isEqualTo(204);
    }

    @Test
    void newItemsArePushedAndReadStateSyncsAcrossDevices() throws Exception {
        var t = team();
        try (var phone = StompTestClient.connect(port, t.bob().client());
             var other = StompTestClient.connect(port, signedIn(t.bob().client().get("/api/me").json().path("email").asString()))) {
            var message = send(t.ann(), t.general(), "@Bob 看看", List.of(t.bob().id()), false, null);
            var created = phone.await("activity.created");
            assertThat(created).isNotNull();
            var data = created.path("data");
            assertThat(data.path("kind").asString()).isEqualTo("mention");
            assertThat(data.path("message").path("id").asString()).isEqualTo(message.path("id").asString());
            assertThat(data.path("actor").path("displayName").asString()).isEqualTo("Ann");
            assertThat(data.path("read").asBoolean()).isFalse();
            assertThat(other.await("activity.created")).isNotNull();

            // 在一台设备上标已读，另一台收到 activity.read
            assertThat(t.bob().client().post("/api/activity/" + data.path("id").asString() + "/read", Map.of()).status())
                .isEqualTo(204);
            var read = other.await("activity.read");
            assertThat(read).isNotNull();
            assertThat(read.path("data").path("ids").get(0).asString()).isEqualTo(data.path("id").asString());
            assertThat(read.path("data").path("unreadCount").asLong()).isZero();

            // 全部已读：all: true
            send(t.ann(), t.general(), "@Bob 再看", List.of(t.bob().id()), false, null);
            assertThat(t.bob().client().post("/api/activity/read-all", Map.of()).status()).isEqualTo(204);
            var all = other.await(e -> "activity.read".equals(e.path("type").asString()) && e.path("data").path("all").asBoolean());
            assertThat(all).isNotNull();
            assertThat(all.path("data").path("unreadCount").asLong()).isZero();
        }
    }

    @Test
    void filtersAndPaging() {
        var t = team();
        var bobMessage = send(t.bob(), t.general(), "我的", List.of(), false, null).path("id").asString();
        for (int i = 0; i < 34; i++) {
            send(t.ann(), t.general(), "@Bob " + i, List.of(t.bob().id()), false, null);
        }
        send(t.cat(), t.general(), "回复", List.of(), false, bobMessage);

        var page1 = items(t.bob(), "");
        assertThat(page1.path("items")).hasSize(30);
        assertThat(page1.path("nextCursor").asString()).isNotEmpty();
        // 新的在前：最新的是回复
        assertThat(page1.path("items").get(0).path("kind").asString()).isEqualTo("reply");
        var page2 = items(t.bob(), "?before=" + page1.path("nextCursor").asString());
        assertThat(page2.path("items")).hasSize(5);
        assertThat(page2.path("nextCursor").isNull() || page2.path("nextCursor").isMissingNode()).isTrue();
        var seen = new java.util.HashSet<String>();
        page1.path("items").forEach(i -> seen.add(i.path("id").asString()));
        page2.path("items").forEach(i -> assertThat(seen.add(i.path("id").asString())).isTrue());

        // @我：不含回复
        assertThat(items(t.bob(), "?filter=mentions").path("items")).hasSize(30);
        assertThat(items(t.bob(), "?filter=mentions&before=" + items(t.bob(), "?filter=mentions").path("nextCursor").asString())
            .path("items")).hasSize(4);
        assertThat(unread(t.bob())).isEqualTo(35);
        // 点一条标已读后，「未读」少一条
        t.bob().client().post("/api/activity/" + page1.path("items").get(0).path("id").asString() + "/read", Map.of());
        assertThat(unread(t.bob())).isEqualTo(34);
        assertThat(items(t.bob(), "?filter=unread").path("items")).hasSize(30);
        assertThat(t.bob().client().get("/api/activity?filter=nope").status()).isEqualTo(400);
        t.bob().client().post("/api/activity/read-all", Map.of());
        assertThat(unread(t.bob())).isZero();
        assertThat(items(t.bob(), "?filter=unread").path("items")).isEmpty();
        assertThat(items(t.bob(), "").path("items")).hasSize(30);
    }

    @Test
    void cleanupDeletesOldItemsAndKeepsTheNewest500PerPerson() {
        var t = team();
        send(t.ann(), t.general(), "@Bob 旧的", List.of(t.bob().id()), false, null);
        var item = list(t.bob()).getFirst().path("id").asString();
        jdbc.sql("UPDATE activity_items SET created_at = now() - interval '31 days' WHERE id = :id")
            .param("id", UUID.fromString(item)).update();
        send(t.ann(), t.general(), "@Bob 新的", List.of(t.bob().id()), false, null);
        assertThat(list(t.bob())).hasSize(2);

        activity.cleanup();
        assertThat(list(t.bob())).hasSize(1);
        assertThat(list(t.bob()).getFirst().path("message").path("preview").asString()).isEqualTo("@Bob 新的");

        // 每人最多 500 条：塞 510 条，只留最新的 500
        var message = UUID.fromString(list(t.bob()).getFirst().path("message").path("id").asString());
        var conversation = UUID.fromString(t.general());
        var bob = UUID.fromString(t.bob().id());
        for (int i = 0; i < 510; i++) {
            jdbc.sql("""
                    INSERT INTO activity_items (id, user_id, kind, actor_id, conversation_id, message_id, message_seq, created_at)
                    VALUES (:id, :user, 'reply', :actor, :conv, :msg, 1, now() - make_interval(secs => :age))
                    """)
                .param("id", UUID.randomUUID()).param("user", bob).param("actor", UUID.fromString(t.ann().id()))
                .param("conv", conversation).param("msg", message).param("age", 10 + i).update();
        }
        assertThat(activity.cleanup()).isEqualTo(11);
        var remaining = jdbc.sql("SELECT count(*) FROM activity_items WHERE user_id = :u").param("u", bob)
            .query(Long.class).single();
        assertThat(remaining).isEqualTo(500);
    }

    @Test
    void missedCallRecordsAreNotListed() {
        var ann = person("Ann");
        var bob = person("Bob");
        var dm = ann.client().post("/api/chats", Map.of("userIds", List.of(bob.id()))).json().path("id").asString();
        callRecords.record(new CallRecords.CallRecord(UUID.fromString(dm), UUID.randomUUID(), UUID.fromString(ann.id()),
            "voice", false, "missed", 0, 2, java.util.Set.of(UUID.fromString(bob.id()))));
        assertThat(list(bob)).isEmpty();
        assertThat(unread(bob)).isZero();
    }

    @Test
    void activityNeedsLogin() {
        assertThat(client().get("/api/activity").status()).isEqualTo(401);
    }
}
