package app.chat.file;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 「文件」页：所有聊天和频道里发过的文件汇总、筛选、翻页、收藏；只看得到自己所在会话里的 */
class FileCenterTests extends IntegrationTest {

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    private static String chatWith(ApiClient from, String... userIds) {
        var res = from.post("/api/chats", Map.of("userIds", List.of(userIds)));
        assertThat(res.status()).isIn(200, 201);
        return res.json().path("id").asString();
    }

    /** 上传一个文件并发出去，返回附件 id */
    private static String send(ApiClient client, String conversationId, String name, String type) {
        return send(client, conversationId, name, type, ("x " + name).getBytes(StandardCharsets.UTF_8));
    }

    private static String send(ApiClient client, String conversationId, String name, String type, byte[] bytes) {
        var up = client.upload("/api/conversations/" + conversationId + "/attachments", name, type, bytes);
        assertThat(up.status()).as(up.body()).isEqualTo(201);
        var id = up.json().path("id").asString();
        var res = client.post("/api/conversations/" + conversationId + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "", "attachmentIds", List.of(id)));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return id;
    }

    private static List<String> names(JsonNode page) {
        var names = new ArrayList<String>();
        page.path("files").forEach(f -> names.add(f.path("fileName").asString()));
        return names;
    }

    @Test
    void imagesAndVideosAreSeparateTypes() throws Exception {
        var me = signedUp(uniqueEmail("files-media"), "Me");
        var amy = signedUp(uniqueEmail("files-media-amy"), "Amy");
        var chat = chatWith(me, me(amy));
        var image = new java.awt.image.BufferedImage(40, 30, java.awt.image.BufferedImage.TYPE_INT_RGB);
        var png = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(image, "png", png);
        // mp4 的文件头：前 4 字节是长度，接着 ftyp 和品牌
        var mp4 = new byte[2048];
        System.arraycopy("\0\0\0\u0018ftypisom".getBytes(StandardCharsets.ISO_8859_1), 0, mp4, 0, 12);
        send(amy, chat, "photo.png", "image/png", png.toByteArray());
        send(amy, chat, "clip.mp4", "video/mp4", mp4);
        send(amy, chat, "plan.pdf", "application/pdf");

        assertThat(names(me.get("/api/files?type=images").json())).containsExactly("photo.png");
        assertThat(names(me.get("/api/files?type=videos").json())).containsExactly("clip.mp4");
        // 旧版本传的 media：图片和视频一起
        assertThat(names(me.get("/api/files?type=media").json())).containsExactly("clip.mp4", "photo.png");
        assertThat(names(me.get("/api/files?type=other").json())).isEmpty();
    }

    @Test
    void listsFilesFromAllMyConversationsWithFiltersAndPages() {
        var me = signedUp(uniqueEmail("files-me"), "Me");
        var amy = signedUp(uniqueEmail("files-amy"), "Amy Lin");
        var bob = signedUp(uniqueEmail("files-bob"), "Bob");
        var amyId = me(amy);
        var withAmy = chatWith(me, amyId);
        var amyAndBob = chatWith(amy, me(bob));

        send(amy, withAmy, "plan.pdf", "application/pdf");
        send(me, withAmy, "report.docx", "application/octet-stream");
        send(amy, withAmy, "budget.xlsx", "application/octet-stream");
        // 我不在的聊天：看不到
        send(amy, amyAndBob, "secret.pdf", "application/pdf");

        var all = me.get("/api/files").json();
        assertThat(names(all)).containsExactly("budget.xlsx", "report.docx", "plan.pdf");
        assertThat(all.path("nextCursor").isNull()).isTrue();
        var first = all.path("files").get(0);
        assertThat(first.path("senderId").asString()).isEqualTo(amyId);
        assertThat(first.path("senderName").asString()).isEqualTo("Amy Lin");
        assertThat(first.path("conversationId").asString()).isEqualTo(withAmy);
        assertThat(first.path("conversationType").asString()).isEqualTo("dm");
        assertThat(first.path("starred").asBoolean()).isFalse();

        assertThat(names(me.get("/api/files?scope=received").json())).containsExactly("budget.xlsx", "plan.pdf");
        assertThat(names(me.get("/api/files?scope=mine").json())).containsExactly("report.docx");
        assertThat(names(me.get("/api/files?type=pdf").json())).containsExactly("plan.pdf");
        assertThat(names(me.get("/api/files?type=spreadsheets").json())).containsExactly("budget.xlsx");
        assertThat(names(me.get("/api/files?type=documents").json())).containsExactly("report.docx");
        assertThat(names(me.get("/api/files?q=PLA").json())).containsExactly("plan.pdf");
        // 按人的名字也找得到
        assertThat(names(me.get("/api/files?q=" + URLEncoder.encode("amy l", StandardCharsets.UTF_8)).json()))
            .containsExactly("budget.xlsx", "plan.pdf");
        assertThat(names(me.get("/api/files?sender=" + amyId).json())).containsExactly("budget.xlsx", "plan.pdf");
        assertThat(names(me.get("/api/files?conversation=" + amyAndBob).json())).isEmpty();
        assertThat(me.get("/api/files?type=nope").status()).isEqualTo(400);
        assertThat(me.get("/api/files?scope=nope").status()).isEqualTo(400);
        assertThat(me.get("/api/files?cursor=nope").status()).isEqualTo(400);

        // 一页一个，跟着 nextCursor 往后翻
        var seen = new ArrayList<String>();
        String cursor = null;
        do {
            var page = me.get("/api/files?limit=1" + (cursor == null ? "" : "&cursor="
                + URLEncoder.encode(cursor, StandardCharsets.UTF_8))).json();
            seen.addAll(names(page));
            cursor = page.path("nextCursor").isNull() ? null : page.path("nextCursor").asString();
        } while (cursor != null);
        assertThat(seen).containsExactly("budget.xlsx", "report.docx", "plan.pdf");

        var overview = me.get("/api/files/overview").json();
        assertThat(overview.path("received").asLong()).isEqualTo(2);
        assertThat(overview.path("mine").asLong()).isEqualTo(1);
        assertThat(overview.path("starred").asLong()).isZero();
        assertThat(overview.path("senders").size()).isEqualTo(1);
        assertThat(overview.path("senders").get(0).path("userId").asString()).isEqualTo(amyId);
        assertThat(overview.path("senders").get(0).path("count").asLong()).isEqualTo(2);
        assertThat(overview.path("senders").get(0).has("avatarUrl")).isTrue();
        assertThat(overview.path("conversations").size()).isEqualTo(1);
        assertThat(overview.path("conversations").get(0).path("conversationId").asString()).isEqualTo(withAmy);
        assertThat(overview.path("conversations").get(0).path("count").asLong()).isEqualTo(3);
    }

    @Test
    void starringIsPersonalAndOnlyForFilesICanSee() {
        var me = signedUp(uniqueEmail("star-me"), "Me");
        var amy = signedUp(uniqueEmail("star-amy"), "Amy");
        var bob = signedUp(uniqueEmail("star-bob"), "Bob");
        var withAmy = chatWith(me, me(amy));
        var amyAndBob = chatWith(amy, me(bob));
        var plan = send(amy, withAmy, "plan.pdf", "application/pdf");
        var secret = send(amy, amyAndBob, "secret.pdf", "application/pdf");

        assertThat(me.put("/api/files/" + plan + "/star", Map.of()).status()).isEqualTo(204);
        // 再收藏一次也没事
        assertThat(me.put("/api/files/" + plan + "/star", Map.of()).status()).isEqualTo(204);
        assertThat(me.put("/api/files/" + secret + "/star", Map.of()).status()).isEqualTo(404);
        assertThat(me.put("/api/files/" + UUID.randomUUID() + "/star", Map.of()).status()).isEqualTo(404);

        var starred = me.get("/api/files?scope=starred").json();
        assertThat(names(starred)).containsExactly("plan.pdf");
        assertThat(starred.path("files").get(0).path("starred").asBoolean()).isTrue();
        assertThat(me.get("/api/files/overview").json().path("starred").asLong()).isEqualTo(1);
        // 别人看不到我的收藏
        assertThat(names(amy.get("/api/files?scope=starred").json())).isEmpty();

        assertThat(me.delete("/api/files/" + plan + "/star").status()).isEqualTo(204);
        assertThat(names(me.get("/api/files?scope=starred").json())).isEmpty();
    }

    @Test
    void recalledFilesAreNotListed() {
        var me = signedUp(uniqueEmail("recall-me"), "Me");
        var amy = signedUp(uniqueEmail("recall-amy"), "Amy");
        var withAmy = chatWith(me, me(amy));
        send(amy, withAmy, "keep.pdf", "application/pdf");
        send(amy, withAmy, "oops.pdf", "application/pdf");
        var oops = me.get("/api/files").json().path("files").get(0);
        assertThat(oops.path("fileName").asString()).isEqualTo("oops.pdf");
        assertThat(amy.delete("/api/messages/" + oops.path("messageId").asString()).status()).isIn(200, 204);

        assertThat(names(me.get("/api/files").json())).containsExactly("keep.pdf");
    }
}
