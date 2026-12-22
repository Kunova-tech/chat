package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** 标为未读、转发、置顶消息。 */
class MessageActionsTests extends IntegrationTest {

    @Autowired
    private JdbcClient jdbc;

    /** a 和 b 是私聊（dm），c 只在团队里；channel 是团队默认频道（a 是负责人，b、c 是成员）。 */
    record World(ApiClient a, String aId, ApiClient b, String bId, ApiClient c, String cId, String dm, String team,
                 String channel) {
    }

    private World world() {
        var a = employee("Alice");
        var b = employee("Bob");
        var c = employee("Carol");
        var team = createTeam("Studio", a, b, c);
        var channel = defaultChannel(a, team);
        var dm = a.post("/api/chats", Map.of("userIds", List.of(idOf(b)))).json().path("id").asString();
        return new World(a, idOf(a), b, idOf(b), c, idOf(c), dm, team, channel);
    }

    private static String defaultChannel(ApiClient client, String teamId) {
        for (var conversation : client.get("/api/teams/" + teamId + "/conversations").json()) {
            if (conversation.path("isDefault").asBoolean()) {
                return conversation.path("id").asString();
            }
        }
        throw new AssertionError("no default channel");
    }

    private static JsonNode send(ApiClient client, String conversation, String text) {
        var res = client.post("/api/conversations/" + conversation + "/messages",
            Map.of("clientMsgId", UUID.randomUUID().toString(), "body", text));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static JsonNode conversation(ApiClient client, String id) {
        return client.get("/api/conversations/" + id).json();
    }

    private static List<JsonNode> systemMessages(ApiClient client, String id, String type) {
        var result = new ArrayList<JsonNode>();
        client.get("/api/conversations/" + id + "/messages").json().path("messages").forEach(m -> {
            if (type.equals(m.path("systemEvent").path("type").asString())) {
                result.add(m);
            }
        });
        return result;
    }

    private static List<JsonNode> messagesOf(ApiClient client, String id) {
        var result = new ArrayList<JsonNode>();
        client.get("/api/conversations/" + id + "/messages").json().path("messages").forEach(result::add);
        return result;
    }

    private static ApiClient.Response forward(ApiClient client, String messageId, String... targets) {
        return client.post("/api/messages/" + messageId + "/forward", Map.of("conversationIds", List.of(targets)));
    }

    private static byte[] png(int width, int height) {
        try {
            var out = new ByteArrayOutputStream();
            ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), "png", out);
            return out.toByteArray();
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private static String upload(ApiClient client, String conversation, String name, String type, byte[] content) {
        var res = client.upload("/api/conversations/" + conversation + "/attachments", name, type, content);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json().path("id").asString();
    }

    // ---- 标为未读 ----

    @Test
    void markUnreadMovesTheReadPositionBackAndOnlyBack() throws Exception {
        var w = world();
        var m1 = send(w.a(), w.dm(), "一");
        var m2 = send(w.a(), w.dm(), "二");
        var m3 = send(w.a(), w.dm(), "三");
        assertThat(w.b().post("/api/conversations/" + w.dm() + "/read", Map.of("seq", m3.path("seq").asLong())).status())
            .isEqualTo(204);
        assertThat(conversation(w.b(), w.dm()).path("unreadCount").asLong()).isZero();

        try (var socket = StompTestClient.connect(port, w.b())) {
            var res = w.b().post("/api/conversations/" + w.dm() + "/unread", Map.of("messageId", m2.path("id").asString()));
            assertThat(res.status()).as(res.body()).isEqualTo(204);
            var event = socket.await("read.updated");
            assertThat(event).isNotNull();
            assertThat(event.path("conversationId").asString()).isEqualTo(w.dm());
            assertThat(event.path("data").path("lastReadSeq").asLong()).isEqualTo(m1.path("seq").asLong());
        }
        var after = conversation(w.b(), w.dm());
        assertThat(after.path("lastReadSeq").asLong()).isEqualTo(m1.path("seq").asLong());
        assertThat(after.path("unreadCount").asLong()).isEqualTo(2);
        // 对方不受影响
        assertThat(conversation(w.a(), w.dm()).path("unreadCount").asLong()).isZero();

        // 标一条更晚的：不往前走
        var later = w.b().post("/api/conversations/" + w.dm() + "/unread", Map.of("messageId", m3.path("id").asString()));
        assertThat(later.status()).isEqualTo(204);
        assertThat(conversation(w.b(), w.dm()).path("lastReadSeq").asLong()).isEqualTo(m1.path("seq").asLong());
        assertThat(conversation(w.b(), w.dm()).path("unreadCount").asLong()).isEqualTo(2);
    }

    @Test
    void markUnreadChecksMembershipAndTheMessage() {
        var w = world();
        var m = send(w.a(), w.dm(), "你好");
        var other = send(w.a(), w.channel(), "频道里的");
        // 不在这个私聊里的人：当它不存在
        var outsider = w.c().post("/api/conversations/" + w.dm() + "/unread", Map.of("messageId", m.path("id").asString()));
        assertThat(outsider.status()).isEqualTo(404);
        // 消息不在这个会话里
        var wrong = w.b().post("/api/conversations/" + w.dm() + "/unread", Map.of("messageId", other.path("id").asString()));
        assertThat(wrong.status()).isEqualTo(404);
        // 缺 messageId
        assertThat(w.b().post("/api/conversations/" + w.dm() + "/unread", Map.of()).status()).isEqualTo(400);
    }

    // ---- 转发 ----

    @Test
    void forwardSendsANewMessageToEachTargetInMyName() {
        var w = world();
        var group = w.b().post("/api/chats", Map.of("userIds", List.of(w.aId(), w.cId()))).json().path("id").asString();
        var original = send(w.a(), w.dm(), "会议改到三点");

        var res = forward(w.b(), original.path("id").asString(), group, w.channel());
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var forwarded = res.json().path("messages");
        assertThat(forwarded).hasSize(2);
        assertThat(forwarded.get(0).path("conversationId").asString()).isEqualTo(group);
        assertThat(forwarded.get(1).path("conversationId").asString()).isEqualTo(w.channel());
        for (var m : forwarded) {
            assertThat(m.path("body").asString()).isEqualTo("会议改到三点");
            assertThat(m.path("senderId").asString()).isEqualTo(w.bId());
            assertThat(m.path("id").asString()).isNotEqualTo(original.path("id").asString());
            assertThat(m.path("forwardedFrom").path("senderId").asString()).isEqualTo(w.aId());
            assertThat(m.path("forwardedFrom").path("conversationId").asString()).isEqualTo(w.dm());
        }
        // 别人在目标里读到的也带「转发自」；自己转发的不算自己的未读，别人算
        var seen = messagesOf(w.c(), group);
        assertThat(seen).hasSize(1);
        assertThat(seen.get(0).path("forwardedFrom").path("senderId").asString()).isEqualTo(w.aId());
        assertThat(conversation(w.c(), group).path("unreadCount").asLong()).isEqualTo(1);
        // 普通消息没有 forwardedFrom
        assertThat(original.path("forwardedFrom").isNull() || original.path("forwardedFrom").isMissingNode()).isTrue();
    }

    @Test
    void forwardingAForwardKeepsTheOriginalSource() {
        var w = world();
        var original = send(w.a(), w.dm(), "原话");
        var first = forward(w.b(), original.path("id").asString(), w.channel()).json().path("messages").get(0);
        var group = w.b().post("/api/chats", Map.of("userIds", List.of(w.cId()))).json().path("id").asString();
        var second = forward(w.b(), first.path("id").asString(), group).json().path("messages").get(0);
        assertThat(second.path("forwardedFrom").path("senderId").asString()).isEqualTo(w.aId());
        assertThat(second.path("forwardedFrom").path("conversationId").asString()).isEqualTo(w.dm());
    }

    @Test
    void forwardedAttachmentsAreCopiesThatSurviveRecallingTheOriginal() {
        var w = world();
        var image = upload(w.a(), w.dm(), "photo.png", "image/png", png(1600, 900));
        var doc = upload(w.a(), w.dm(), "notes.txt", "text/plain", "笔记".getBytes(StandardCharsets.UTF_8));
        var sent = w.a().post("/api/conversations/" + w.dm() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "", "attachmentIds", List.of(image, doc)));
        assertThat(sent.status()).as(sent.body()).isEqualTo(201);

        var res = forward(w.b(), sent.json().path("id").asString(), w.channel());
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var copy = res.json().path("messages").get(0);
        var files = copy.path("attachments");
        assertThat(files).hasSize(2);
        var imageCopy = files.get(0).path("id").asString();
        var docCopy = files.get(1).path("id").asString();
        assertThat(imageCopy).isNotEqualTo(image);
        assertThat(files.get(0).path("fileName").asString()).isEqualTo("photo.png");
        assertThat(files.get(0).path("width").asInt()).isEqualTo(1600);
        assertThat(files.get(0).path("thumbnail").asBoolean()).isTrue();

        // 撤回原消息：原来的附件没了，转发出去的还能下载（原文件和缩略图）
        assertThat(w.a().delete("/api/messages/" + sent.json().path("id").asString()).status()).isEqualTo(200);
        assertThat(w.b().download("/api/files/" + image).statusCode()).isEqualTo(404);
        var download = w.c().download("/api/files/" + imageCopy);
        assertThat(download.statusCode()).isEqualTo(200);
        assertThat(download.body().length).isGreaterThan(0);
        assertThat(w.c().download("/api/files/" + imageCopy + "/thumbnail").statusCode()).isEqualTo(200);
        assertThat(new String(w.c().download("/api/files/" + docCopy).body(), StandardCharsets.UTF_8)).isEqualTo("笔记");
        // 反过来：撤回转发的消息，不影响原消息（再转发一份验证）
        var again = w.a().post("/api/conversations/" + w.dm() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "再来",
            "attachmentIds", List.of(upload(w.a(), w.dm(), "b.txt", "text/plain", "B".getBytes(StandardCharsets.UTF_8)))));
        var originalFile = again.json().path("attachments").get(0).path("id").asString();
        var forwardedAgain = forward(w.b(), again.json().path("id").asString(), w.channel()).json().path("messages").get(0);
        w.b().delete("/api/messages/" + forwardedAgain.path("id").asString());
        assertThat(w.a().download("/api/files/" + originalFile).statusCode()).isEqualTo(200);
    }

    @Test
    void forwardRefusesSystemRecalledAndNotMessagesYouCanSee() {
        var w = world();
        // 系统消息：改频道名留下一条
        w.a().patch("/api/conversations/" + w.channel(), Map.of("name", "新名字"));
        var system = systemMessages(w.a(), w.channel(), "channel_renamed").getFirst();
        var res = forward(w.b(), system.path("id").asString(), w.dm());
        assertThat(res.status()).isEqualTo(400);
        assertThat(res.code()).isEqualTo("cannot_forward");

        // 撤回的
        var recalled = send(w.a(), w.dm(), "发错了");
        w.a().delete("/api/messages/" + recalled.path("id").asString());
        var res2 = forward(w.b(), recalled.path("id").asString(), w.channel());
        assertThat(res2.status()).isEqualTo(400);
        assertThat(res2.code()).isEqualTo("cannot_forward");

        // 不在源会话里的人：当它不存在
        var secret = send(w.a(), w.dm(), "只有我们俩");
        var outsider = forward(w.c(), secret.path("id").asString(), w.channel());
        assertThat(outsider.status()).isEqualTo(404);
        assertThat(messagesOf(w.a(), w.channel()).stream().filter(m -> "只有我们俩".equals(m.path("body").asString())))
            .isEmpty();
        // 消息不存在
        assertThat(forward(w.b(), UUID.randomUUID().toString(), w.channel()).status()).isEqualTo(404);
    }

    @Test
    void forwardIsAllOrNothing() {
        var w = world();
        var original = send(w.a(), w.dm(), "要转发的");
        var good = w.b().post("/api/chats", Map.of("userIds", List.of(w.cId()))).json().path("id").asString();

        // 目标里有一个自己不在的会话（a 和 c 的私聊）：404，好的那个也不发
        var notMine = w.a().post("/api/chats", Map.of("userIds", List.of(w.cId()))).json().path("id").asString();
        var res = forward(w.b(), original.path("id").asString(), good, notMine);
        assertThat(res.status()).as(res.body()).isEqualTo(404);
        assertThat(messagesOf(w.b(), good)).isEmpty();
        assertThat(messagesOf(w.a(), notMine)).isEmpty();

        // 公告模式的频道，普通成员不能发：403，好的那个也不发
        assertThat(w.a().patch("/api/conversations/" + w.channel(), Map.of("postPolicy", "leaders")).status()).isEqualTo(200);
        var announce = forward(w.b(), original.path("id").asString(), good, w.channel());
        assertThat(announce.status()).isEqualTo(403);
        assertThat(announce.code()).isEqualTo("announcement_only");
        assertThat(messagesOf(w.b(), good)).isEmpty();
        // 负责人可以转发到公告频道
        assertThat(forward(w.a(), original.path("id").asString(), w.channel()).status()).isEqualTo(200);
    }

    @Test
    void retryingAForwardWithTheSameBatchDoesNotSendTwice() {
        var w = world();
        var original = send(w.a(), w.dm(), "要转发的").path("id").asString();
        var other = w.b().post("/api/chats", Map.of("userIds", List.of(w.cId()))).json().path("id").asString();
        var batch = UUID.randomUUID().toString();
        var path = "/api/messages/" + original + "/forward";
        var first = w.b().post(path, Map.of("conversationIds", List.of(other), "batchId", batch));
        assertThat(first.status()).as(first.body()).isEqualTo(200);

        // 重试时多带了一个会话：发过的返回原来那条，只发新的
        var retry = w.b().post(path, Map.of("conversationIds", List.of(other, w.channel()), "batchId", batch));
        assertThat(retry.status()).as(retry.body()).isEqualTo(200);
        assertThat(retry.json().path("messages")).hasSize(2);
        assertThat(retry.json().path("messages").get(0).path("id").asString())
            .isEqualTo(first.json().path("messages").get(0).path("id").asString());
        assertThat(messagesOf(w.b(), other)).hasSize(1);

        // 另一次转发（新的 batchId）照常再发
        w.b().post(path, Map.of("conversationIds", List.of(other), "batchId", UUID.randomUUID().toString()));
        assertThat(messagesOf(w.b(), other)).hasSize(2);
    }

    @Test
    void forwardNeedsOneToTenTargets() {
        var w = world();
        var original = send(w.a(), w.dm(), "x");
        var none = w.b().post("/api/messages/" + original.path("id").asString() + "/forward",
            Map.of("conversationIds", List.of()));
        assertThat(none.status()).isEqualTo(400);
        var many = new ArrayList<String>();
        for (int i = 0; i < 11; i++) {
            many.add(UUID.randomUUID().toString());
        }
        var tooMany = w.b().post("/api/messages/" + original.path("id").asString() + "/forward",
            Map.of("conversationIds", many));
        assertThat(tooMany.status()).isEqualTo(400);
        // 重复的目标只发一次
        var twice = forward(w.b(), original.path("id").asString(), w.channel(), w.channel());
        assertThat(twice.status()).isEqualTo(200);
        assertThat(twice.json().path("messages")).hasSize(1);
    }

    // ---- 置顶 ----

    @Test
    void pinShowsOnTheConversationAndLeavesASystemLine() throws Exception {
        var w = world();
        var m = send(w.a(), w.channel(), "  下周一\n全员开会  ");
        try (var socket = StompTestClient.connect(port, w.c())) {
            var res = w.b().put("/api/messages/" + m.path("id").asString() + "/pin", Map.of());
            assertThat(res.status()).as(res.body()).isEqualTo(204);
            var created = socket.await(e -> "message.created".equals(e.path("type").asString())
                && "message_pinned".equals(e.path("data").path("systemEvent").path("type").asString()));
            assertThat(created).isNotNull();
            assertThat(created.path("data").path("systemEvent").path("messageId").asString())
                .isEqualTo(m.path("id").asString());
            assertThat(created.path("data").path("senderId").asString()).isEqualTo(w.bId());

            var pins = socket.await("conversation.pins");
            assertThat(pins).isNotNull();
            assertThat(pins.path("conversationId").asString()).isEqualTo(w.channel());
            assertThat(pins.path("data").path("pinnedMessages")).hasSize(1);
        }
        var pinned = conversation(w.c(), w.channel()).path("pinnedMessages");
        assertThat(pinned).hasSize(1);
        var item = pinned.get(0);
        assertThat(item.path("messageId").asString()).isEqualTo(m.path("id").asString());
        assertThat(item.path("seq").asLong()).isEqualTo(m.path("seq").asLong());
        assertThat(item.path("senderId").asString()).isEqualTo(w.aId());
        assertThat(item.path("pinnedBy").asString()).isEqualTo(w.bId());
        assertThat(item.path("excerpt").asString()).isEqualTo("下周一 全员开会");
        assertThat(item.path("createdAt").asString()).isNotEmpty();
        assertThat(systemMessages(w.c(), w.channel(), "message_pinned")).hasSize(1);
        // 会话列表不带置顶
        var list = w.c().get("/api/teams/" + w.team() + "/conversations").json();
        assertThat(list.get(0).has("pinnedMessages")).isFalse();
    }

    @Test
    void pinningTwiceDoesNothingAndUnpinLeavesASystemLine() throws Exception {
        var w = world();
        var m = send(w.a(), w.dm(), "重要");
        var path = "/api/messages/" + m.path("id").asString() + "/pin";
        assertThat(w.a().put(path, Map.of()).status()).isEqualTo(204);
        assertThat(w.b().put(path, Map.of()).status()).isEqualTo(204);
        assertThat(systemMessages(w.a(), w.dm(), "message_pinned")).hasSize(1);
        assertThat(conversation(w.a(), w.dm()).path("pinnedMessages")).hasSize(1);

        try (var socket = StompTestClient.connect(port, w.a())) {
            assertThat(w.b().delete(path).status()).isEqualTo(204);
            var pins = socket.await("conversation.pins");
            assertThat(pins.path("data").path("pinnedMessages")).isEmpty();
        }
        assertThat(conversation(w.a(), w.dm()).path("pinnedMessages")).isEmpty();
        var lines = systemMessages(w.a(), w.dm(), "message_unpinned");
        assertThat(lines).hasSize(1);
        assertThat(lines.get(0).path("systemEvent").path("messageId").asString()).isEqualTo(m.path("id").asString());
        // 没置顶时再取消：什么都不做
        assertThat(w.b().delete(path).status()).isEqualTo(204);
        assertThat(systemMessages(w.a(), w.dm(), "message_unpinned")).hasSize(1);
    }

    @Test
    void atMostThreePinsAndNewestFirst() {
        var w = world();
        var ids = new ArrayList<String>();
        for (int i = 1; i <= 4; i++) {
            ids.add(send(w.a(), w.dm(), "第" + i + "条").path("id").asString());
        }
        for (int i = 0; i < 3; i++) {
            assertThat(w.a().put("/api/messages/" + ids.get(i) + "/pin", Map.of()).status()).isEqualTo(204);
        }
        var full = w.a().put("/api/messages/" + ids.get(3) + "/pin", Map.of());
        assertThat(full.status()).isEqualTo(409);
        assertThat(full.code()).isEqualTo("too_many_pins");
        var pinned = conversation(w.b(), w.dm()).path("pinnedMessages");
        assertThat(pinned).hasSize(3);
        assertThat(pinned.get(0).path("messageId").asString()).isEqualTo(ids.get(2));
        assertThat(pinned.get(2).path("messageId").asString()).isEqualTo(ids.get(0));
        // 取消一条后可以再置顶；已经置顶的再置顶不受上限影响
        assertThat(w.a().delete("/api/messages/" + ids.get(0) + "/pin").status()).isEqualTo(204);
        assertThat(w.a().put("/api/messages/" + ids.get(3) + "/pin", Map.of()).status()).isEqualTo(204);
        assertThat(w.a().put("/api/messages/" + ids.get(3) + "/pin", Map.of()).status()).isEqualTo(204);
        assertThat(conversation(w.b(), w.dm()).path("pinnedMessages").get(0).path("messageId").asString())
            .isEqualTo(ids.get(3));
    }

    @Test
    void announcementChannelsOnlyLetLeadersPin() {
        var w = world();
        var m = send(w.a(), w.channel(), "公告");
        assertThat(w.a().patch("/api/conversations/" + w.channel(), Map.of("postPolicy", "leaders")).status())
            .isEqualTo(200);
        var path = "/api/messages/" + m.path("id").asString() + "/pin";
        var denied = w.b().put(path, Map.of());
        assertThat(denied.status()).isEqualTo(403);
        assertThat(w.a().put(path, Map.of()).status()).isEqualTo(204);
        assertThat(w.b().delete(path).status()).isEqualTo(403);
        assertThat(conversation(w.b(), w.channel()).path("pinnedMessages")).hasSize(1);
        assertThat(w.a().delete(path).status()).isEqualTo(204);
    }

    @Test
    void pinChecksMembershipAndTheKindOfMessage() {
        var w = world();
        var m = send(w.a(), w.dm(), "私下说");
        assertThat(w.c().put("/api/messages/" + m.path("id").asString() + "/pin", Map.of()).status()).isEqualTo(404);
        assertThat(w.c().delete("/api/messages/" + m.path("id").asString() + "/pin").status()).isEqualTo(404);
        assertThat(w.b().put("/api/messages/" + UUID.randomUUID() + "/pin", Map.of()).status()).isEqualTo(404);

        w.a().patch("/api/conversations/" + w.channel(), Map.of("name", "改个名"));
        var system = systemMessages(w.a(), w.channel(), "channel_renamed").getFirst();
        assertThat(w.a().put("/api/messages/" + system.path("id").asString() + "/pin", Map.of()).status()).isEqualTo(400);

        var gone = send(w.a(), w.dm(), "撤回的");
        w.a().delete("/api/messages/" + gone.path("id").asString());
        var res = w.a().put("/api/messages/" + gone.path("id").asString() + "/pin", Map.of());
        assertThat(res.status()).isEqualTo(409);
        assertThat(res.code()).isEqualTo("message_deleted");
    }

    @Test
    void recallingAPinnedMessageUnpinsItQuietly() throws Exception {
        var w = world();
        var m = send(w.a(), w.dm(), "会撤回的");
        assertThat(w.b().put("/api/messages/" + m.path("id").asString() + "/pin", Map.of()).status()).isEqualTo(204);
        try (var socket = StompTestClient.connect(port, w.b())) {
            assertThat(w.a().delete("/api/messages/" + m.path("id").asString()).status()).isEqualTo(200);
            var pins = socket.await("conversation.pins");
            assertThat(pins).isNotNull();
            assertThat(pins.path("data").path("pinnedMessages")).isEmpty();
        }
        assertThat(conversation(w.b(), w.dm()).path("pinnedMessages")).isEmpty();
        assertThat(systemMessages(w.a(), w.dm(), "message_unpinned")).isEmpty();
    }

    @Test
    void editingAPinnedMessagePushesNewPinsButEditingAnUnpinnedOneDoesNot() throws Exception {
        var w = world();
        var pinned = send(w.a(), w.dm(), "旧内容");
        var plain = send(w.a(), w.dm(), "不置顶");
        assertThat(w.b().put("/api/messages/" + pinned.path("id").asString() + "/pin", Map.of()).status())
            .isEqualTo(204);
        try (var socket = StompTestClient.connect(port, w.b())) {
            assertThat(w.a().patch("/api/messages/" + plain.path("id").asString(), Map.of("body", "改了")).status())
                .isEqualTo(200);
            assertThat(socket.await("message.updated")).isNotNull();
            assertThat(socket.withinOneSecond("conversation.pins")).isNull();

            assertThat(w.a().patch("/api/messages/" + pinned.path("id").asString(), Map.of("body", "新内容")).status())
                .isEqualTo(200);
            var pins = socket.await("conversation.pins");
            assertThat(pins).isNotNull();
            assertThat(pins.path("data").path("pinnedMessages").get(0).path("excerpt").asString()).isEqualTo("新内容");
        }
    }

    @Test
    void aPinInADmWithADeactivatedPartnerCanStillBeRemoved() {
        var w = world();
        var m = send(w.a(), w.dm(), "要取消的");
        var other = send(w.a(), w.dm(), "再来一条");
        var path = "/api/messages/" + m.path("id").asString() + "/pin";
        assertThat(w.a().put(path, Map.of()).status()).isEqualTo(204);
        jdbc.sql("UPDATE users SET status = 'disabled' WHERE id = :id").param("id", UUID.fromString(w.bId())).update();
        var pin = w.a().put("/api/messages/" + other.path("id").asString() + "/pin", Map.of());
        assertThat(pin.status()).isEqualTo(409);
        assertThat(pin.code()).isEqualTo("recipient_inactive");
        assertThat(w.a().delete(path).status()).isEqualTo(204);
        assertThat(conversation(w.a(), w.dm()).path("pinnedMessages")).isEmpty();
    }

    @Test
    void pinExcerptIsCutByCodePointsNotInTheMiddleOfAnEmoji() {
        var w = world();
        var m = send(w.a(), w.dm(), "a".repeat(99) + "😀" + "尾巴");
        assertThat(w.b().put("/api/messages/" + m.path("id").asString() + "/pin", Map.of()).status()).isEqualTo(204);
        var excerpt = conversation(w.a(), w.dm()).path("pinnedMessages").get(0).path("excerpt").asString();
        assertThat(excerpt).isEqualTo("a".repeat(99) + "😀…");
    }

    /** 把消息的发送时间往前挪，模拟它是很久以前发的 */
    private void age(JsonNode message, String interval) {
        jdbc.sql("UPDATE messages SET created_at = now() - CAST(:i AS interval) WHERE id = :id")
            .param("i", interval).param("id", UUID.fromString(message.path("id").asString())).update();
    }

    @Test
    void aMessageCarriesItsEditAndRecallDeadlines() {
        var w = world();
        var m = send(w.a(), w.dm(), "你好");
        var created = java.time.Instant.parse(m.path("createdAt").asString());
        var day = java.time.Duration.ofHours(24);
        assertThat(java.time.Instant.parse(m.path("editableUntil").asString())).isEqualTo(created.plus(day));
        assertThat(java.time.Instant.parse(m.path("recallableUntil").asString())).isEqualTo(created.plus(day));
        var recalled = w.a().delete("/api/messages/" + m.path("id").asString()).json();
        assertThat(recalled.path("editableUntil").isNull()).isTrue();
        assertThat(recalled.path("recallableUntil").isNull()).isTrue();
    }

    @Test
    void editingAndRecallingStopAfter24Hours() {
        var w = world();
        var fresh = send(w.a(), w.dm(), "刚发的");
        age(fresh, "23 hours 59 minutes");
        var path = "/api/messages/" + fresh.path("id").asString();
        assertThat(w.a().patch(path, Map.of("body", "改了")).status()).isEqualTo(200);

        var old = send(w.a(), w.dm(), "昨天的");
        age(old, "24 hours 1 minute");
        var oldPath = "/api/messages/" + old.path("id").asString();
        var edit = w.a().patch(oldPath, Map.of("body", "改了"));
        assertThat(edit.status()).isEqualTo(409);
        assertThat(edit.code()).isEqualTo("edit_expired");
        var recall = w.a().delete(oldPath);
        assertThat(recall.status()).isEqualTo(409);
        assertThat(recall.code()).isEqualTo("recall_expired");
        // 内容原样留着
        assertThat(messagesOf(w.b(), w.dm()).stream().filter(x -> x.path("id").equals(old.path("id"))).findFirst()
            .orElseThrow().path("body").asString()).isEqualTo("昨天的");

        // 时限内撤回的，过了时限再撤回一次照常成功（不变）
        var recalled = send(w.a(), w.dm(), "撤回的");
        var recalledPath = "/api/messages/" + recalled.path("id").asString();
        assertThat(w.a().delete(recalledPath).status()).isEqualTo(200);
        age(recalled, "3 days");
        assertThat(w.a().delete(recalledPath).status()).isEqualTo(200);
    }

    // ---- 编辑记录 ----

    private static List<String> bodies(JsonNode history) {
        var result = new ArrayList<String>();
        history.path("versions").forEach(v -> result.add(v.path("body").asString()));
        return result;
    }

    @Test
    void editHistoryKeepsEveryVersionNewestFirstForEveryMember() {
        var w = world();
        var m = send(w.a(), w.dm(), "第一版");
        var path = "/api/messages/" + m.path("id").asString();
        // 没编辑过：只有现在这一版，就是原文
        var plain = w.b().get(path + "/edits").json();
        assertThat(bodies(plain)).containsExactly("第一版");
        assertThat(plain.path("complete").asBoolean()).isTrue();

        w.a().patch(path, Map.of("body", "第二版"));
        var second = w.a().patch(path, Map.of("body", "第三版")).json();
        // 内容没变（只是再存一次）不多一版
        w.a().patch(path, Map.of("body", "第三版"));

        var history = w.b().get(path + "/edits").json();
        assertThat(bodies(history)).containsExactly("第三版", "第二版", "第一版");
        assertThat(history.path("complete").asBoolean()).isTrue();
        var versions = history.path("versions");
        // 每一版写下的时间：现在这版是最后一次编辑，最早一版是发送时间
        assertThat(versions.get(0).path("writtenAt").asString()).isEqualTo(second.path("editedAt").asString());
        assertThat(java.time.Instant.parse(versions.get(2).path("writtenAt").asString()))
            .isEqualTo(java.time.Instant.parse(m.path("createdAt").asString()));
    }

    @Test
    void editHistoryBeforeThisFeatureSaysItIsIncomplete() {
        var w = world();
        var m = send(w.a(), w.dm(), "原文");
        var id = UUID.fromString(m.path("id").asString());
        // 模拟这个功能之前的编辑：edited_at 有值，但没存旧版本
        jdbc.sql("UPDATE messages SET body = '旧的改法', edited_at = now() WHERE id = :id").param("id", id).update();
        var path = "/api/messages/" + id;
        var before = w.a().get(path + "/edits").json();
        assertThat(bodies(before)).containsExactly("旧的改法");
        assertThat(before.path("complete").asBoolean()).isFalse();

        w.a().patch(path, Map.of("body", "新的改法"));
        var after = w.a().get(path + "/edits").json();
        assertThat(bodies(after)).containsExactly("新的改法", "旧的改法");
        assertThat(after.path("complete").asBoolean()).isFalse();
    }

    @Test
    void editHistoryIsGoneAfterRecallAndHiddenFromPeopleWhoCannotSeeTheMessage() {
        var w = world();
        var m = send(w.a(), w.dm(), "第一版");
        var path = "/api/messages/" + m.path("id").asString();
        w.a().patch(path, Map.of("body", "第二版"));

        // 不在会话里：当它不存在
        assertThat(w.c().get(path + "/edits").status()).isEqualTo(404);
        assertThat(w.a().get("/api/messages/" + UUID.randomUUID() + "/edits").status()).isEqualTo(404);
        // 自己删掉的消息（只对自己删除）：看不到它的记录，别人照常
        w.b().post("/api/messages/hide", Map.of("messageIds", List.of(m.path("id").asString())));
        assertThat(w.b().get(path + "/edits").status()).isEqualTo(404);
        assertThat(w.a().get(path + "/edits").status()).isEqualTo(200);

        // 撤回：旧版本一起删掉
        w.a().delete(path);
        var recalled = w.a().get(path + "/edits");
        assertThat(recalled.status()).isEqualTo(409);
        assertThat(recalled.code()).isEqualTo("message_deleted");
        assertThat(jdbc.sql("SELECT count(*) FROM message_edits WHERE message_id = :id")
            .param("id", UUID.fromString(m.path("id").asString())).query(Long.class).single()).isZero();
    }

    @Test
    void anAttachmentOnlyMessageIsShownByItsFileName() {
        var w = world();
        var file = upload(w.a(), w.dm(), "报价单.pdf", "application/pdf", "pdf".getBytes(StandardCharsets.UTF_8));
        var sent = w.a().post("/api/conversations/" + w.dm() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "", "attachmentIds", List.of(file)));
        assertThat(w.b().put("/api/messages/" + sent.json().path("id").asString() + "/pin", Map.of()).status())
            .isEqualTo(204);
        assertThat(conversation(w.a(), w.dm()).path("pinnedMessages").get(0).path("excerpt").asString())
            .isEqualTo("报价单.pdf");
    }
}
