package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * 冲刺 3：引用回复、表情、编辑、撤回、@提及、置顶、个人资料。
 * 验收标准是「每个操作另一台设备 1 秒内看到」，所以推送都用 withinOneSecond 等。
 */
class InteractionFlowTests extends IntegrationTest {

    record Team(String id, String channel, ApiClient admin, String adminId, ApiClient member, String memberId) {
    }

    private Team team() {
        var admin = signedUp(uniqueEmail("admin"), "Admin");
        var member = signedUp(uniqueEmail("member"), "Member");
        var teamId = createTeam("Studio", admin, member);
        var channel = admin.get("/api/teams/" + teamId + "/conversations").json().get(0).path("id").asString();
        return new Team(teamId, channel, admin, me(admin), member, me(member));
    }

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    private static JsonNode send(ApiClient client, String conversationId, Map<String, Object> extra) {
        var body = new HashMap<String, Object>(extra);
        body.putIfAbsent("clientMsgId", UUID.randomUUID().toString());
        var res = client.post("/api/conversations/" + conversationId + "/messages", body);
        assertThat(res.status()).isEqualTo(201);
        return res.json();
    }

    private static JsonNode send(ApiClient client, String conversationId, String text) {
        return send(client, conversationId, Map.of("body", text));
    }

    private static long lastSeq(ApiClient client, String conversationId) {
        return client.get("/api/conversations/" + conversationId).json().path("lastSeq").asLong();
    }

    private static List<String> bodies(JsonNode messages) {
        var result = new ArrayList<String>();
        messages.forEach(m -> result.add(m.path("body").asString()));
        return result;
    }

    @Test
    void repliesShowInTheChatWithAQuoteOfTheOriginal() throws Exception {
        var t = team();
        var original = send(t.admin(), t.channel(), "周五发布可以吗？");
        var originalId = original.path("id").asString();

        try (var adminSocket = StompTestClient.connect(port, t.admin())) {
            var reply = send(t.member(), t.channel(), Map.of("body", "可以", "replyToId", originalId));
            assertThat(reply.path("replyToId").asString()).isEqualTo(originalId);
            assertThat(reply.path("replyTo").path("body").asString()).isEqualTo("周五发布可以吗？");
            assertThat(reply.path("replyTo").path("senderId").asString()).isEqualTo(t.adminId());

            var created = adminSocket.withinOneSecond("message.created");
            assertThat(created).isNotNull();
            assertThat(created.path("data").path("replyTo").path("id").asString()).isEqualTo(originalId);
            // 原消息本身没有变化，不再推它的更新
            assertThat(adminSocket.await(e -> "message.updated".equals(e.path("type").asString()), 300)).isNull();

            // 回复的回复也可以
            var replyId = reply.path("id").asString();
            var nested = send(t.admin(), t.channel(), Map.of("body", "好", "replyToId", replyId));
            assertThat(nested.path("replyTo").path("body").asString()).isEqualTo("可以");
        }

        // 回复和普通消息一样在主列表里，按顺序
        var main = t.admin().get("/api/conversations/" + t.channel() + "/messages").json();
        assertThat(bodies(main.path("messages"))).containsExactly("周五发布可以吗？", "可以", "好");
        assertThat(main.path("messages").get(1).path("replyTo").path("body").asString()).isEqualTo("周五发布可以吗？");

        // 不能引用别的会话里的消息
        var dm = t.admin().post("/api/chats", Map.of("userIds", List.of(t.memberId())))
            .json().path("id").asString();
        var crossed = t.admin().post("/api/conversations/" + dm + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "x", "replyToId", originalId));
        assertThat(crossed.code()).isEqualTo("invalid_reply");
    }

    @Test
    void editingIsLimitedToTheSenderAndSeenEverywhere() throws Exception {
        var t = team();
        var message = send(t.admin(), t.channel(), "明天十点开会");
        var path = "/api/messages/" + message.path("id").asString();

        try (var memberSocket = StompTestClient.connect(port, t.member())) {
            var edited = t.admin().patch(path, Map.of("body", "明天十一点开会"));
            assertThat(edited.status()).isEqualTo(200);
            var event = memberSocket.withinOneSecond("message.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("body").asString()).isEqualTo("明天十一点开会");
            assertThat(event.path("data").path("editedAt").isNull()).isFalse();
            assertThat(event.path("data").path("seq").asLong()).isEqualTo(message.path("seq").asLong());
            assertThat(event.path("data").path("updatedSeq").asLong()).isGreaterThan(message.path("seq").asLong());
        }

        assertThat(t.member().patch(path, Map.of("body", "改别人的")).code()).isEqualTo("not_author");
        // 内容没变不占号
        long before = lastSeq(t.admin(), t.channel());
        t.admin().patch(path, Map.of("body", "明天十一点开会"));
        assertThat(lastSeq(t.admin(), t.channel())).isEqualTo(before);
    }

    @Test
    void recallClearsTheMessageForEveryone() throws Exception {
        var t = team();
        var original = send(t.member(), t.channel(), "发错了，内含密码");
        var path = "/api/messages/" + original.path("id").asString();
        t.admin().post(path + "/reactions", Map.of("emoji", "👍"));
        var reply = send(t.admin(), t.channel(), Map.of("body", "？", "replyToId", original.path("id").asString()));

        assertThat(t.admin().delete(path).code()).isEqualTo("not_author");
        try (var adminSocket = StompTestClient.connect(port, t.admin())) {
            var recalled = t.member().delete(path);
            assertThat(recalled.status()).isEqualTo(200);
            var event = adminSocket.withinOneSecond("message.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("body").asString()).isEmpty();
            assertThat(event.path("data").path("deletedAt").isNull()).isFalse();
            assertThat(event.path("data").path("reactions").size()).isZero();
        }
        assertThat(t.member().patch(path, Map.of("body", "再改")).code()).isEqualTo("message_deleted");
        assertThat(t.admin().post(path + "/reactions", Map.of("emoji", "👍")).code()).isEqualTo("message_deleted");
        // 撤回的消息不能再被回复，引用它的回复也不再露出内容
        assertThat(t.admin().post("/api/conversations/" + t.channel() + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "x", "replyToId", original.path("id").asString()))
            .code()).isEqualTo("message_deleted");
        var messages = t.admin().get("/api/conversations/" + t.channel() + "/messages").json().path("messages");
        JsonNode quoted = null;
        for (var m : messages) {
            if (m.path("id").asString().equals(reply.path("id").asString())) {
                quoted = m.path("replyTo");
            }
        }
        assertThat(quoted).isNotNull();
        assertThat(quoted.path("deleted").asBoolean()).isTrue();
        assertThat(quoted.path("body").asString()).isEmpty();
    }

    @Test
    void reactionsToggleAndOnlyAllowedEmojiCount() throws Exception {
        var t = team();
        var message = send(t.admin(), t.channel(), "上线了");
        var path = "/api/messages/" + message.path("id").asString() + "/reactions";

        try (var adminSocket = StompTestClient.connect(port, t.admin())) {
            var added = t.member().post(path, Map.of("emoji", "🎉"));
            assertThat(added.status()).isEqualTo(200);
            var event = adminSocket.withinOneSecond("message.updated");
            assertThat(event).isNotNull();
            var reactions = event.path("data").path("reactions");
            assertThat(reactions.get(0).path("emoji").asString()).isEqualTo("🎉");
            assertThat(reactions.get(0).path("userIds").get(0).asString()).isEqualTo(t.memberId());
        }

        long before = lastSeq(t.admin(), t.channel());
        t.member().post(path, Map.of("emoji", "🎉"));
        assertThat(lastSeq(t.admin(), t.channel())).isEqualTo(before);

        var removed = t.member().delete(path + "?emoji=" + java.net.URLEncoder.encode("🎉", java.nio.charset.StandardCharsets.UTF_8));
        assertThat(removed.json().path("reactions").size()).isZero();
        assertThat(t.member().post(path, Map.of("emoji", "<b>")).code()).isEqualTo("invalid_emoji");
        assertThat(t.member().post(path, Map.of("emoji", "😀😀")).code()).isEqualTo("invalid_emoji");
        // 面板里的任意一个表情都能用，不只是原来的 10 个
        var tear = t.member().post(path, Map.of("emoji", "🥲"));
        assertThat(tear.json().path("reactions").get(0).path("emoji").asString()).isEqualTo("🥲");
    }

    @Test
    void eachPersonKeepsOnlyOneReaction() throws Exception {
        var t = team();
        var message = send(t.admin(), t.channel(), "周五聚餐");
        var path = "/api/messages/" + message.path("id").asString() + "/reactions";

        t.admin().post(path, Map.of("emoji", "👍"));
        t.member().post(path, Map.of("emoji", "👍"));
        // 换一个表情：自己原来的 👍 被换掉，别人的 👍 还在
        var swapped = t.member().post(path, Map.of("emoji", "❤️"));
        var reactions = swapped.json().path("reactions");
        assertThat(reactions.size()).isEqualTo(2);
        assertThat(reactions.get(0).path("emoji").asString()).isEqualTo("👍");
        assertThat(reactions.get(0).path("userIds").size()).isEqualTo(1);
        assertThat(reactions.get(0).path("userIds").get(0).asString()).isNotEqualTo(t.memberId());
        assertThat(reactions.get(1).path("emoji").asString()).isEqualTo("❤️");
        assertThat(reactions.get(1).path("userIds").get(0).asString()).isEqualTo(t.memberId());
    }

    @Test
    void mentionsMarkTheConversationForTheMentionedPerson() throws Exception {
        var t = team();
        var outsider = signedUp(uniqueEmail("outsider"), "Outsider");

        send(t.admin(), t.channel(), Map.of("body", "@Member 看一下", "mentionIds", List.of(t.memberId(), me(outsider))));
        var sent = send(t.admin(), t.channel(), Map.of("body", "@频道 注意", "mentionsAll", true));
        assertThat(sent.path("mentionsAll").asBoolean()).isTrue();

        var view = t.member().get("/api/conversations/" + t.channel()).json();
        assertThat(view.path("mentionCount").asLong()).isEqualTo(2);
        assertThat(view.path("unreadCount").asLong()).isEqualTo(2);
        // 自己 @ 的不算自己的
        assertThat(t.admin().get("/api/conversations/" + t.channel()).json().path("mentionCount").asLong()).isZero();

        var first = t.member().get("/api/conversations/" + t.channel() + "/messages").json().path("messages").get(0);
        assertThat(first.path("mentionIds").toString()).contains(t.memberId()).doesNotContain(me(outsider));

        t.member().post("/api/conversations/" + t.channel() + "/read", Map.of("seq", view.path("lastSeq").asLong()));
        assertThat(t.member().get("/api/conversations/" + t.channel()).json().path("mentionCount").asLong()).isZero();

        // 私聊里没有 @频道
        var dm = t.admin().post("/api/chats", Map.of("userIds", List.of(t.memberId())))
            .json().path("id").asString();
        assertThat(send(t.admin(), dm, Map.of("body", "@频道", "mentionsAll", true)).path("mentionsAll").asBoolean())
            .isFalse();
    }

    @Test
    void catchUpReturnsChangesMadeWhileOffline() {
        var t = team();
        var a = send(t.admin(), t.channel(), "一");
        var b = send(t.admin(), t.channel(), "二");
        var page = t.member().get("/api/conversations/" + t.channel() + "/messages").json();
        long syncSeq = page.path("syncSeq").asLong();
        assertThat(syncSeq).isEqualTo(2);

        // 成员「断网」期间：编辑旧消息、加表情、撤回、发新消息
        t.admin().patch("/api/messages/" + a.path("id").asString(), Map.of("body", "一（改）"));
        t.admin().post("/api/messages/" + a.path("id").asString() + "/reactions", Map.of("emoji", "👀"));
        t.admin().delete("/api/messages/" + b.path("id").asString());
        send(t.admin(), t.channel(), "三");

        var caught = t.member().get("/api/conversations/" + t.channel() + "/messages?after=" + syncSeq).json();
        var byBody = new HashMap<Long, JsonNode>();
        caught.path("messages").forEach(m -> byBody.put(m.path("seq").asLong(), m));
        assertThat(byBody.get(1L).path("body").asString()).isEqualTo("一（改）");
        assertThat(byBody.get(1L).path("reactions").get(0).path("emoji").asString()).isEqualTo("👀");
        assertThat(byBody.get(2L).path("deletedAt").isNull()).isFalse();
        assertThat(caught.path("messages").size()).isEqualTo(3);
        assertThat(caught.path("syncSeq").asLong()).isEqualTo(lastSeq(t.member(), t.channel()));
        assertThat(caught.path("hasMore").asBoolean()).isFalse();
    }

    @Test
    void pinningIsPersonalAndSyncsAcrossMyDevices() throws Exception {
        var t = team();
        var otherDevice = client();
        otherDevice.post("/api/auth/login", Map.of("email", t.member().get("/api/me").json().path("email").asString(),
            "password", PASSWORD));

        try (var otherSocket = StompTestClient.connect(port, otherDevice)) {
            var pinned = t.member().put("/api/conversations/" + t.channel() + "/pin", Map.of("pinned", true));
            assertThat(pinned.json().path("pinned").asBoolean()).isTrue();
            var event = otherSocket.withinOneSecond("conversation.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("pinned").asBoolean()).isTrue();
        }
        assertThat(t.admin().get("/api/conversations/" + t.channel()).json().path("pinned").asBoolean()).isFalse();
    }

    /** 管理员建一个公开频道，成员加入，返回频道 id。 */
    private static String channelBoth(Team t, String name) {
        var id = t.admin().post("/api/teams/" + t.id() + "/channels", Map.of("name", name)).json().path("id").asString();
        assertThat(t.member().post("/api/conversations/" + id + "/join", Map.of()).status()).isEqualTo(200);
        return id;
    }

    private static JsonNode pin(ApiClient client, String id, boolean pinned, String afterId) {
        var body = new HashMap<String, Object>();
        body.put("pinned", pinned);
        if (afterId != null) {
            body.put("afterId", afterId);
        }
        var res = client.put("/api/conversations/" + id + "/pin", body);
        assertThat(res.status()).isEqualTo(200);
        return res.json();
    }

    /** 这个人在这个团队里置顶的会话，按 pinPosition 从小到大。 */
    private static List<String> pinOrder(ApiClient client, Team t) {
        var list = client.get("/api/teams/" + t.id() + "/conversations").json();
        var pinned = new ArrayList<JsonNode>();
        list.forEach(c -> {
            if (c.path("pinned").asBoolean()) {
                pinned.add(c);
            }
        });
        pinned.sort(java.util.Comparator.comparingDouble(c -> c.path("pinPosition").asDouble()));
        return pinned.stream().map(c -> c.path("id").asString()).toList();
    }

    @Test
    void pinnedOrderIsMineAndFollowsAfterId() {
        var t = team();
        var a = channelBoth(t, "a");
        var b = channelBoth(t, "b");
        var c = channelBoth(t, "c");
        pin(t.member(), a, true, null);
        pin(t.member(), b, true, null);
        pin(t.member(), c, true, null);
        assertThat(pinOrder(t.member(), t)).containsExactly(c, b, a);

        pin(t.member(), b, true, a);
        assertThat(pinOrder(t.member(), t)).containsExactly(c, a, b);

        pin(t.member(), b, true, null);
        assertThat(pinOrder(t.member(), t)).containsExactly(b, c, a);

        // 别人的顺序和位置不受影响
        assertThat(pinOrder(t.admin(), t)).isEmpty();
        assertThat(t.admin().get("/api/conversations/" + a).json().path("pinPosition").isNull()).isTrue();
    }

    @Test
    void unpinClearsPosition() {
        var t = team();
        var a = channelBoth(t, "a");
        assertThat(pin(t.member(), a, true, null).path("pinPosition").isNull()).isFalse();
        var unpinned = pin(t.member(), a, false, null);
        assertThat(unpinned.path("pinned").asBoolean()).isFalse();
        assertThat(unpinned.path("pinPosition").isNull()).isTrue();
    }

    @Test
    void afterIdMustBeMyPinInTheSameView() {
        var t = team();
        var a = channelBoth(t, "a");
        var b = channelBoth(t, "b");
        pin(t.member(), a, true, null);

        // 没置顶的
        assertThat(t.member().put("/api/conversations/" + a + "/pin", Map.of("pinned", true, "afterId", b)).code())
            .isEqualTo("invalid_pin_position");
        // 自己
        assertThat(t.member().put("/api/conversations/" + a + "/pin", Map.of("pinned", true, "afterId", a)).code())
            .isEqualTo("invalid_pin_position");
        // 别的团队的频道
        var otherAdmin = signedUp(uniqueEmail("admin"), "Other");
        var otherTeam = createTeam("Other", otherAdmin, t.member());
        var foreign = otherAdmin.get("/api/teams/" + otherTeam + "/conversations").json().get(0).path("id").asString();
        pin(t.member(), foreign, true, null);
        assertThat(t.member().put("/api/conversations/" + b + "/pin", Map.of("pinned", true, "afterId", foreign)).code())
            .isEqualTo("invalid_pin_position");
        // 不是成员的会话
        var stranger = signedUp(uniqueEmail("stranger"), "Stranger");
        assertThat(stranger.put("/api/conversations/" + a + "/pin", Map.of("pinned", true)).status()).isEqualTo(404);
        assertThat(t.member().put("/api/conversations/" + b + "/pin",
            Map.of("pinned", true, "afterId", UUID.randomUUID().toString())).code()).isEqualTo("invalid_pin_position");
    }

    @Test
    void movingSyncsToMyOtherDevices() throws Exception {
        var t = team();
        var a = channelBoth(t, "a");
        var b = channelBoth(t, "b");
        pin(t.member(), a, true, null);
        pin(t.member(), b, true, null);
        var otherDevice = client();
        otherDevice.post("/api/auth/login", Map.of("email", t.member().get("/api/me").json().path("email").asString(),
            "password", PASSWORD));

        try (var otherSocket = StompTestClient.connect(port, otherDevice)) {
            var moved = pin(t.member(), b, true, a);
            var event = otherSocket.withinOneSecond("conversation.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("pinPosition").asDouble()).isEqualTo(moved.path("pinPosition").asDouble());
            assertThat(event.path("data").path("id").asString()).isEqualTo(b);
        }
    }

    @Test
    void manyMovesStillKeepOrder() {
        var t = team();
        var a = channelBoth(t, "a");
        var b = channelBoth(t, "b");
        var c = channelBoth(t, "c");
        var x = channelBoth(t, "x");
        pin(t.member(), c, true, null);
        pin(t.member(), b, true, null);
        pin(t.member(), a, true, null);
        pin(t.member(), x, true, null);
        // 顺序 x, a, b, c；反复把最后一个挪到 a 后面，a 和后一个的间隔每次减半，会触发重新编号
        var order = new ArrayList<>(List.of(x, a, b, c));
        for (int i = 0; i < 60; i++) {
            var last = order.remove(order.size() - 1);
            order.add(order.indexOf(a) + 1, last);
            pin(t.member(), last, true, a);
        }
        assertThat(pinOrder(t.member(), t)).isEqualTo(order);
    }

    @Test
    void profileChangesReachTeammatesAndMyOtherDevices() throws Exception {
        var t = team();
        var otherDevice = client();
        otherDevice.post("/api/auth/login", Map.of("email", t.member().get("/api/me").json().path("email").asString(),
            "password", PASSWORD));

        // 名字自己不能改，只有管理员能改：让团队管理员同时是公司的管理员
        accounts.makeSuperadmin(UUID.fromString(t.adminId()));

        try (var adminSocket = StompTestClient.connect(port, t.admin());
             var otherSocket = StompTestClient.connect(port, otherDevice)) {
            assertThat(t.admin().patch("/api/admin/employees/" + t.memberId(), Map.of("displayName", "王芳芳")).status())
                .isEqualTo(200);
            var renamed = adminSocket.withinOneSecond("user.updated");
            assertThat(renamed).isNotNull();
            assertThat(renamed.path("data").path("displayName").asString()).isEqualTo("王芳芳");
            assertThat(otherSocket.withinOneSecond("me.updated").path("data").path("displayName").asString())
                .isEqualTo("王芳芳");

            adminSocket.drain();
            t.member().patch("/api/me", Map.of("theme", "light", "locale", "en", "wallpaper", "waves"));
            var me = otherSocket.withinOneSecond("me.updated");
            assertThat(me.path("data").path("theme").asString()).isEqualTo("light");
            assertThat(me.path("data").path("locale").asString()).isEqualTo("en");
            assertThat(me.path("data").path("wallpaper").asString()).isEqualTo("waves");
            // 深浅色、语言和聊天背景是个人的事，不通知同事
            assertThat(adminSocket.await(e -> "user.updated".equals(e.path("type").asString()), 300)).isNull();
        }
    }

    @Test
    void profileChangeReachesColleaguesWithoutTeam() throws Exception {
        var boss = employee("Boss");
        accounts.makeSuperadmin(UUID.fromString(boss.get("/api/me").json().path("id").asString()));
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annId = ann.get("/api/me").json().path("id").asString();
        ann.post("/api/chats", Map.of("userIds", List.of(ben.get("/api/me").json().path("id").asString())));
        try (var benSocket = StompTestClient.connect(port, ben)) {
            assertThat(boss.patch("/api/admin/employees/" + annId, Map.of("displayName", "安安")).status()).isEqualTo(200);
            var event = benSocket.withinOneSecond("user.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("data").path("userId").asString()).isEqualTo(annId);
            assertThat(event.path("data").path("displayName").asString()).isEqualTo("安安");
        }
    }
}
