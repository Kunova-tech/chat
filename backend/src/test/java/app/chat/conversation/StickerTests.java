package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * 自创贴纸：建包、传图（重新编码成最长边 512 的透明 PNG）、全公司都能看能加、只有主人能改；
 * 贴纸消息：正文为空、不能编辑、能转发、撤回后贴纸没了；贴纸删了旧消息照样显示。
 */
class StickerTests extends IntegrationTest {

    private static String openChat(ApiClient client, ApiClient other) {
        return client.post("/api/chats", Map.of("userIds", List.of(idOf(other)))).json().path("id").asString();
    }

    /** 一张半透明的图：左半边橙色、右半边全透明 */
    private static byte[] png(int width, int height) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        var g = image.createGraphics();
        g.setColor(Color.ORANGE);
        g.fillRect(0, 0, width / 2, height);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    private static JsonNode newPack(ApiClient client, String name) {
        var res = client.post("/api/stickers/packs", Map.of("name", name));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static JsonNode addSticker(ApiClient client, String packId) throws Exception {
        var res = client.upload("/api/stickers/packs/" + packId + "/stickers", "s.png", "image/png", png(800, 400));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static ApiClient.Response sendSticker(ApiClient client, String conversationId, String stickerId) {
        return client.post("/api/conversations/" + conversationId + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "", "stickerId", stickerId));
    }

    @Test
    void ownerBuildsAPackAndTheImageIsAShrunkTransparentPng() throws Exception {
        var ann = employee("Ann");
        var pack = newPack(ann, "  猫猫  ");
        assertThat(pack.path("name").asString()).isEqualTo("猫猫");
        assertThat(pack.path("mine").asBoolean()).isTrue();
        assertThat(pack.path("added").asBoolean()).isTrue();
        var packId = pack.path("id").asString();

        var sticker = addSticker(ann, packId);
        assertThat(sticker.path("width").asInt()).isEqualTo(512);
        assertThat(sticker.path("height").asInt()).isEqualTo(256);
        assertThat(sticker.path("url").asString()).matches("/api/stickers/files/[0-9a-f]{20}\\.png");

        var emoji = ann.patch("/api/stickers/" + sticker.path("id").asString(), Map.of("emoji", "😺"));
        assertThat(emoji.status()).as(emoji.body()).isEqualTo(200);
        assertThat(emoji.json().path("emoji").asString()).isEqualTo("😺");

        var file = employee("Ben").download(sticker.path("url").asString());
        assertThat(file.statusCode()).isEqualTo(200);
        assertThat(file.headers().firstValue("Content-Type")).hasValue("image/png");
        assertThat(file.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
        assertThat(file.headers().firstValue("Cache-Control")).hasValue("private, max-age=31536000, immutable");
        var image = ImageIO.read(new ByteArrayInputStream(file.body()));
        assertThat(image.getWidth()).isEqualTo(512);
        assertThat(image.getColorModel().hasAlpha()).isTrue();
        assertThat(image.getRGB(500, 100) >>> 24).as("右半边还是透明的").isZero();

        var mine = ann.get("/api/stickers/packs").json().path("packs");
        assertThat(mine).hasSize(1);
        assertThat(mine.get(0).path("stickers")).hasSize(1);
        assertThat(mine.get(0).path("stickers").get(0).path("emoji").asString()).isEqualTo("😺");
    }

    /** 两帧 1×1 的 GIF 动图：开头一段注释（元数据），循环设置，结尾后面还拼了别的字节 */
    private static byte[] animatedGif() {
        var out = new ByteArrayOutputStream();
        out.writeBytes("GIF89a".getBytes(StandardCharsets.US_ASCII));
        out.writeBytes(new byte[] {1, 0, 1, 0, (byte) 0x80, 0, 0, 0, 0, 0, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF});
        out.writeBytes(new byte[] {0x21, (byte) 0xFE, 6});
        out.writeBytes("secret".getBytes(StandardCharsets.US_ASCII));
        out.write(0);
        out.writeBytes(new byte[] {0x21, (byte) 0xFF, 11});
        out.writeBytes("NETSCAPE2.0".getBytes(StandardCharsets.US_ASCII));
        out.writeBytes(new byte[] {3, 1, 0, 0, 0});
        for (int color = 0; color < 2; color++) {
            out.writeBytes(new byte[] {0x21, (byte) 0xF9, 4, 0, 10, 0, 0, 0});
            out.writeBytes(new byte[] {0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0});
            out.writeBytes(new byte[] {2, 2, (byte) (color == 0 ? 0x44 : 0x4C), 1, 0});
        }
        out.write(0x3B);
        out.writeBytes("<html>".getBytes(StandardCharsets.US_ASCII));
        return out.toByteArray();
    }

    @Test
    void animatedGifStaysAGifWithoutItsComments() throws Exception {
        var ann = employee("Ann");
        var packId = newPack(ann, "动图").path("id").asString();
        var res = ann.upload("/api/stickers/packs/" + packId + "/stickers", "a.gif", "image/gif", animatedGif());
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var sticker = res.json();
        assertThat(sticker.path("url").asString()).matches("/api/stickers/files/[0-9a-f]{20}\\.gif");
        assertThat(sticker.path("width").asInt()).isEqualTo(1);

        var file = ann.download(sticker.path("url").asString());
        assertThat(file.statusCode()).isEqualTo(200);
        assertThat(file.headers().firstValue("Content-Type")).hasValue("image/gif");
        var text = new String(file.body(), StandardCharsets.ISO_8859_1);
        assertThat(text).startsWith("GIF89a").contains("NETSCAPE2.0").doesNotContain("secret").doesNotContain("<html>");
        try (var in = ImageIO.createImageInputStream(new ByteArrayInputStream(file.body()))) {
            var reader = ImageIO.getImageReaders(in).next();
            reader.setInput(in);
            assertThat(reader.getNumImages(true)).as("两帧都在").isEqualTo(2);
        }
    }

    @Test
    void rejectsWhatIsNotAPicture() throws Exception {
        var ann = employee("Ann");
        var packId = newPack(ann, "坏图").path("id").asString();
        var text = ann.upload("/api/stickers/packs/" + packId + "/stickers", "a.png", "image/png",
            "<html>not a picture</html>".getBytes(StandardCharsets.UTF_8));
        assertThat(text.status()).isEqualTo(400);
        assertThat(text.code()).isEqualTo("invalid_image");
        assertThat(ann.get("/api/stickers/packs/" + packId).json().path("stickers")).isEmpty();

        var blank = ann.post("/api/stickers/packs", Map.of("name", "   "));
        assertThat(blank.status()).isEqualTo(400);
    }

    @Test
    void othersCannotSeeOrChangeSomeoneElsesPack() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var packId = newPack(ann, "Ann 的包").path("id").asString();
        var sticker = addSticker(ann, packId).path("id").asString();

        var seen = ben.get("/api/stickers/packs/" + packId);
        assertThat(seen.status()).isEqualTo(404);
        assertThat(seen.code()).isEqualTo("sticker_pack_not_found");
        assertThat(ann.get("/api/stickers/packs/" + packId).status()).isEqualTo(200);

        assertThat(ben.patch("/api/stickers/packs/" + packId, Map.of("name", "抢走")).code()).isEqualTo("not_pack_owner");
        assertThat(ben.delete("/api/stickers/" + sticker).status()).isEqualTo(403);
        assertThat(ben.upload("/api/stickers/packs/" + packId + "/stickers", "s.png", "image/png", png(10, 10))
            .status()).isEqualTo(403);
        assertThat(ben.delete("/api/stickers/packs/" + packId).status()).isEqualTo(403);
        // 以前的「加整个包」没有了
        assertThat(ben.put("/api/stickers/packs/" + packId + "/added", Map.of()).status()).isIn(404, 405);
        assertThat(ben.get("/api/stickers/packs").json().path("packs")).isEmpty();
    }

    @Test
    void savingSomeoneElsesStickerCopiesJustThatOne() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var annPack = newPack(ann, "Ann 的包").path("id").asString();
        var first = addSticker(ann, annPack);
        addSticker(ann, annPack);
        var firstId = first.path("id").asString();
        assertThat(ann.patch("/api/stickers/" + firstId, Map.of("emoji", "😺")).status()).isEqualTo(200);

        // 还没有包：给个名字新建一个，只复制这一张
        var saved = ben.post("/api/stickers/" + firstId + "/saved", Map.of("packName", "我的贴纸"));
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        var copy = saved.json();
        assertThat(copy.path("id").asString()).isNotEqualTo(firstId);
        assertThat(copy.path("packId").asString()).isNotEqualTo(annPack);
        assertThat(copy.path("url").asString()).isEqualTo(first.path("url").asString());
        assertThat(copy.path("emoji").asString()).isEqualTo("😺");
        var benPacks = ben.get("/api/stickers/packs").json().path("packs");
        assertThat(benPacks).hasSize(1);
        assertThat(benPacks.get(0).path("mine").asBoolean()).isTrue();
        assertThat(benPacks.get(0).path("name").asString()).isEqualTo("我的贴纸");
        assertThat(benPacks.get(0).path("stickers")).hasSize(1);
        var benPack = benPacks.get(0).path("id").asString();

        // 再收藏同一张：不再复制，返回原来那份
        var again = ben.post("/api/stickers/" + firstId + "/saved", Map.of("packId", benPack));
        assertThat(again.status()).isEqualTo(200);
        assertThat(again.json().path("id").asString()).isEqualTo(copy.path("id").asString());
        assertThat(ben.get("/api/stickers/packs/" + benPack).json().path("stickers")).hasSize(1);

        // 原来那张删了，我收藏的还在
        assertThat(ann.delete("/api/stickers/" + firstId).status()).isEqualTo(204);
        assertThat(ben.get("/api/stickers/packs/" + benPack).json().path("stickers")).hasSize(1);

        // 不能收藏进别人的包；没有这张贴纸 404；不给包也不给名字 400
        var second = addSticker(ann, annPack).path("id").asString();
        assertThat(ben.post("/api/stickers/" + second + "/saved", Map.of("packId", annPack)).code())
            .isEqualTo("not_pack_owner");
        assertThat(ben.post("/api/stickers/" + UUID.randomUUID() + "/saved", Map.of("packId", benPack)).code())
            .isEqualTo("sticker_not_found");
        assertThat(ben.post("/api/stickers/" + second + "/saved", Map.of()).status()).isEqualTo(400);

        // 收藏进已有的包：包变了，推 stickers.changed 给自己
        try (var benSocket = StompTestClient.connect(port, ben)) {
            var into = ben.post("/api/stickers/" + second + "/saved", Map.of("packId", benPack));
            assertThat(into.status()).as(into.body()).isEqualTo(200);
            assertThat(benSocket.withinOneSecond("stickers.changed")).isNotNull();
        }
        assertThat(ben.get("/api/stickers/packs/" + benPack).json().path("stickers")).hasSize(2);
    }

    @Test
    void reordersStickersAndPacks() throws Exception {
        var ann = employee("Ann");
        var first = newPack(ann, "一").path("id").asString();
        var second = newPack(ann, "二").path("id").asString();
        var a = addSticker(ann, first).path("id").asString();
        var b = addSticker(ann, first).path("id").asString();

        var reordered = ann.put("/api/stickers/packs/" + first + "/stickers/order", Map.of("ids", List.of(b, a)));
        assertThat(reordered.status()).as(reordered.body()).isEqualTo(200);
        assertThat(reordered.json().path("stickers").get(0).path("id").asString()).isEqualTo(b);
        assertThat(ann.put("/api/stickers/packs/" + first + "/stickers/order", Map.of("ids", List.of(a))).code())
            .isEqualTo("invalid_order");

        assertThat(ann.put("/api/stickers/packs/order", Map.of("ids", List.of(second, first))).status()).isEqualTo(204);
        var packs = ann.get("/api/stickers/packs").json().path("packs");
        assertThat(packs.get(0).path("id").asString()).isEqualTo(second);
    }

    @Test
    void stickerMessagesStayAfterTheStickerIsGone() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var chat = openChat(ann, ben);
        var packId = newPack(ann, "表情").path("id").asString();
        var sticker = addSticker(ann, packId);
        var stickerId = sticker.path("id").asString();

        var mixed = ann.post("/api/conversations/" + chat + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "带字", "stickerId", stickerId));
        assertThat(mixed.status()).isEqualTo(400);

        var sent = sendSticker(ann, chat, stickerId);
        assertThat(sent.status()).as(sent.body()).isEqualTo(201);
        var message = sent.json();
        assertThat(message.path("body").asString()).isEmpty();
        assertThat(message.path("sticker").path("id").asString()).isEqualTo(stickerId);
        assertThat(message.path("sticker").path("url").asString()).isEqualTo(sticker.path("url").asString());
        var messageId = message.path("id").asString();

        // 回复贴纸：引用里带着那张贴纸
        var reply = ben.post("/api/conversations/" + chat + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "哈哈", "replyToId", messageId));
        assertThat(reply.json().path("replyTo").path("sticker").path("id").asString()).isEqualTo(stickerId);

        var edit = ann.patch("/api/messages/" + messageId, Map.of("body", "改成字"));
        assertThat(edit.code()).isEqualTo("sticker_readonly");

        // 贴纸删了，已经发出的消息照样显示，再发就不行
        assertThat(ann.delete("/api/stickers/" + stickerId).status()).isEqualTo(204);
        var listed = ben.get("/api/conversations/" + chat + "/messages").json().path("messages");
        assertThat(listed.get(0).path("sticker").path("url").asString()).isEqualTo(sticker.path("url").asString());
        assertThat(ben.download(sticker.path("url").asString()).statusCode()).isEqualTo(200);
        assertThat(sendSticker(ann, chat, stickerId).code()).isEqualTo("invalid_sticker");

        // 转发带着贴纸
        var other = openChat(ann, employee("Cat"));
        var forwarded = ann.post("/api/messages/" + messageId + "/forward", Map.of("conversationIds", List.of(other)));
        assertThat(forwarded.status()).as(forwarded.body()).isEqualTo(200);
        assertThat(forwarded.json().path("messages").get(0).path("sticker").path("id").asString()).isEqualTo(stickerId);

        // 撤回后贴纸没了
        var recalled = ann.delete("/api/messages/" + messageId);
        assertThat(recalled.status()).as(recalled.body()).isEqualTo(200);
        assertThat(recalled.json().path("sticker").isNull()).isTrue();
    }

    @Test
    void anyoneCanSendAnyPacksSticker() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var chat = openChat(ben, ann);
        var packId = newPack(ann, "公用").path("id").asString();
        var stickerId = addSticker(ann, packId).path("id").asString();

        var sent = sendSticker(ben, chat, stickerId);
        assertThat(sent.status()).as(sent.body()).isEqualTo(201);
        assertThat(sent.json().path("sticker").path("packId").asString()).isEqualTo(packId);
    }
}
