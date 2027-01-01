package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import app.chat.support.StompTestClient;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * 贴纸（ADR-0032）：每个人一个收藏（新加的在前、只有自己看得到、能收藏别人发的那一张）；
 * 公司贴纸包（编辑和管理员管，草稿别人看不到，发布了全公司都有，可以各自隐藏）；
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

    private static JsonNode favorite(ApiClient client) throws Exception {
        var res = client.upload("/api/stickers/favorites", "s.png", "image/png", png(800, 400));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static JsonNode mine(ApiClient client) {
        var res = client.get("/api/stickers");
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        return res.json();
    }

    private static List<String> ids(JsonNode stickers) {
        var list = new ArrayList<String>();
        stickers.forEach(s -> list.add(s.path("id").asString()));
        return list;
    }

    /** 我拿到的公司包里 id 是这个的那一个；没有返回 null */
    private static JsonNode companyPack(ApiClient client, String packId) {
        for (var p : mine(client).path("company")) {
            if (p.path("id").asString().equals(packId)) {
                return p;
            }
        }
        return null;
    }

    private static ApiClient.Response sendSticker(ApiClient client, String conversationId, String stickerId) {
        return client.post("/api/conversations/" + conversationId + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "", "stickerId", stickerId));
    }

    @Test
    void favoritesTakeAShrunkTransparentPngNewestFirst() throws Exception {
        var ann = employee("Ann");
        assertThat(mine(ann).path("favorites")).isEmpty();
        assertThat(mine(ann).path("canEdit").asBoolean()).isFalse();

        var first = favorite(ann);
        assertThat(first.path("width").asInt()).isEqualTo(512);
        assertThat(first.path("height").asInt()).isEqualTo(256);
        assertThat(first.path("url").asString()).matches("/api/stickers/files/[0-9a-f]{20}\\.png");
        var second = favorite(ann);
        assertThat(second.path("packId").asString()).isEqualTo(first.path("packId").asString());
        assertThat(ids(mine(ann).path("favorites")))
            .containsExactly(second.path("id").asString(), first.path("id").asString());

        var file = employee("Ben").download(first.path("url").asString());
        assertThat(file.statusCode()).isEqualTo(200);
        assertThat(file.headers().firstValue("Content-Type")).hasValue("image/png");
        assertThat(file.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
        assertThat(file.headers().firstValue("Cache-Control")).hasValue("private, max-age=31536000, immutable");
        var image = ImageIO.read(new ByteArrayInputStream(file.body()));
        assertThat(image.getWidth()).isEqualTo(512);
        assertThat(image.getColorModel().hasAlpha()).isTrue();
        assertThat(image.getRGB(500, 100) >>> 24).as("右半边还是透明的").isZero();
    }

    /**
     * 小图：传完以后后台做成 WebP，面板、聊天各一份；没做好之前转到原图（不让浏览器记住）。要装了 ffmpeg（CI 和正式镜像里有）
     */
    @Test
    void smallVersionsAreMadeInTheBackground() throws Exception {
        assumeTrue(ffmpegInstalled(), "ffmpeg is not installed here");
        var ann = employee("Ann");
        var gif = Files.createTempFile("sticker", ".gif");
        try {
            var made = new ProcessBuilder("ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-f", "lavfi",
                "-i", "testsrc2=size=400x300:rate=25:duration=1", gif.toString()).inheritIO().start();
            assertThat(made.waitFor()).isZero();
            var original = Files.readAllBytes(gif);
            var res = ann.upload("/api/stickers/favorites", "a.gif", "image/gif", original);
            assertThat(res.status()).as(res.body()).isEqualTo(201);
            var url = res.json().path("url").asString();

            var chat = webp(ann, url + "/chat");
            var panel = webp(ann, url + "/panel");
            assertThat(size(chat)).containsExactly(320, 240);
            assertThat(size(panel)).containsExactly(160, 120);
            assertThat(frames(chat)).as("聊天里保持原来的帧数").isEqualTo(25);
            assertThat(frames(panel)).as("面板里帧数减半").isBetween(12, 14);
            assertThat(panel.length).isLessThan(chat.length);
            assertThat(chat.length).isLessThan(original.length);
            // 点开看大图还是原图
            assertThat(ann.download(url).headers().firstValue("Content-Type")).hasValue("image/gif");

            assertThat(ann.download(url + "/huge").statusCode()).isEqualTo(404);
            assertThat(ann.download("/api/stickers/files/nope.gif/chat").statusCode()).isEqualTo(404);
        } finally {
            Files.deleteIfExists(gif);
        }
    }

    /** 还没做好的：转到原图，不让浏览器记住，做好了下次就拿到小的 */
    @Test
    void withoutASmallVersionTheOriginalIsUsed() throws Exception {
        var ann = employee("Ann");
        var original = "/api/stickers/files/00000000000000000000.png";
        var res = ann.download(original + "/chat");
        assertThat(res.statusCode()).isEqualTo(302);
        assertThat(res.headers().firstValue("Location").orElse("")).endsWith(original);
        assertThat(res.headers().firstValue("Cache-Control")).hasValue("no-store");
    }

    /** 等后台做好（最多 30 秒），返回小图 */
    private static byte[] webp(ApiClient client, String url) throws Exception {
        for (int i = 0; i < 150; i++) {
            var res = client.download(url);
            if (res.headers().firstValue("Content-Type").orElse("").equals("image/webp")) {
                assertThat(res.headers().firstValue("Cache-Control")).hasValue("private, max-age=31536000, immutable");
                return res.body();
            }
            Thread.sleep(200);
        }
        throw new AssertionError("no small version: " + url);
    }

    /** 动图 WebP 开头的 VP8X 块里的宽高 */
    private static int[] size(byte[] webp) {
        assertThat(new String(webp, 12, 4, StandardCharsets.US_ASCII)).isEqualTo("VP8X");
        return new int[] {1 + (webp[24] & 0xFF) + ((webp[25] & 0xFF) << 8), 1 + (webp[27] & 0xFF) + ((webp[28] & 0xFF) << 8)};
    }

    private static int frames(byte[] webp) {
        var text = new String(webp, StandardCharsets.ISO_8859_1);
        int count = 0;
        for (int at = text.indexOf("ANMF"); at >= 0; at = text.indexOf("ANMF", at + 4)) {
            count++;
        }
        return count;
    }

    private static boolean ffmpegInstalled() {
        try {
            return new ProcessBuilder("ffmpeg", "-hide_banner", "-version").redirectErrorStream(true)
                .redirectOutput(ProcessBuilder.Redirect.DISCARD).start().waitFor() == 0;
        } catch (Exception e) {
            return false;
        }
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
        var res = ann.upload("/api/stickers/favorites", "a.gif", "image/gif", animatedGif());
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
    void rejectsWhatIsNotAPicture() {
        var ann = employee("Ann");
        var text = ann.upload("/api/stickers/favorites", "a.png", "image/png",
            "<html>not a picture</html>".getBytes(StandardCharsets.UTF_8));
        assertThat(text.status()).isEqualTo(400);
        assertThat(text.code()).isEqualTo("invalid_image");
        assertThat(mine(ann).path("favorites")).isEmpty();
    }

    @Test
    void favoritesReorderAndDeleteSeveralAtOnce() throws Exception {
        var ann = employee("Ann");
        var a = favorite(ann).path("id").asString();
        var b = favorite(ann).path("id").asString();
        var c = favorite(ann);
        var pack = c.path("packId").asString();
        var cId = c.path("id").asString();

        var order = ann.put("/api/stickers/packs/" + pack + "/stickers/order", Map.of("ids", List.of(a, b, cId)));
        assertThat(order.status()).as(order.body()).isEqualTo(204);
        assertThat(ids(mine(ann).path("favorites"))).containsExactly(a, b, cId);
        assertThat(ann.put("/api/stickers/packs/" + pack + "/stickers/order", Map.of("ids", List.of(a))).code())
            .isEqualTo("invalid_order");

        // 有一张不是这个包的：一张都不删
        var stray = ann.post("/api/stickers/packs/" + pack + "/stickers/delete",
            Map.of("ids", List.of(a, UUID.randomUUID().toString())));
        assertThat(stray.code()).isEqualTo("invalid_stickers");
        assertThat(mine(ann).path("favorites")).hasSize(3);

        var deleted = ann.post("/api/stickers/packs/" + pack + "/stickers/delete", Map.of("ids", List.of(a, cId)));
        assertThat(deleted.status()).as(deleted.body()).isEqualTo(204);
        assertThat(ids(mine(ann).path("favorites"))).containsExactly(b);
    }

    @Test
    void favoritesArePrivate() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var sticker = favorite(ann);
        var pack = sticker.path("packId").asString();
        var id = sticker.path("id").asString();

        assertThat(mine(ben).path("favorites")).isEmpty();
        assertThat(ben.put("/api/stickers/packs/" + pack + "/stickers/order", Map.of("ids", List.of(id))).code())
            .isEqualTo("sticker_pack_not_found");
        assertThat(ben.post("/api/stickers/packs/" + pack + "/stickers/delete", Map.of("ids", List.of(id))).status())
            .isEqualTo(404);
        // 收藏不是公司包：改名、删包、往里传图、隐藏都没有
        assertThat(ann.patch("/api/stickers/packs/" + pack, Map.of("name", "x")).status()).isEqualTo(404);
        assertThat(ann.delete("/api/stickers/packs/" + pack).status()).isEqualTo(404);
        assertThat(ann.upload("/api/stickers/packs/" + pack + "/stickers", "s.png", "image/png", png(10, 10))
            .status()).isEqualTo(404);
        assertThat(ann.put("/api/stickers/packs/" + pack + "/hidden", Map.of("hidden", true)).status()).isEqualTo(404);
    }

    @Test
    void savingSomeoneElsesStickerCopiesJustThatOne() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var first = favorite(ann);
        favorite(ann);
        var firstId = first.path("id").asString();

        var saved = ben.post("/api/stickers/" + firstId + "/saved", Map.of());
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        var copy = saved.json();
        assertThat(copy.path("id").asString()).isNotEqualTo(firstId);
        assertThat(copy.path("packId").asString()).isNotEqualTo(first.path("packId").asString());
        assertThat(copy.path("url").asString()).isEqualTo(first.path("url").asString());
        assertThat(ids(mine(ben).path("favorites"))).containsExactly(copy.path("id").asString());

        // 再收藏同一张：不再复制，返回原来那份
        var again = ben.post("/api/stickers/" + firstId + "/saved", Map.of());
        assertThat(again.json().path("id").asString()).isEqualTo(copy.path("id").asString());
        assertThat(mine(ben).path("favorites")).hasSize(1);

        // 原来那张删了，我收藏的还在
        var annPack = first.path("packId").asString();
        assertThat(ann.post("/api/stickers/packs/" + annPack + "/stickers/delete", Map.of("ids", List.of(firstId)))
            .status()).isEqualTo(204);
        assertThat(mine(ben).path("favorites")).hasSize(1);
        assertThat(ben.post("/api/stickers/" + firstId + "/saved", Map.of()).code()).isEqualTo("sticker_not_found");

        // 收藏了推 stickers.changed 给自己
        var second = favorite(ann).path("id").asString();
        try (var benSocket = StompTestClient.connect(port, ben)) {
            var into = ben.post("/api/stickers/" + second + "/saved", Map.of());
            assertThat(into.status()).as(into.body()).isEqualTo(200);
            assertThat(benSocket.withinOneSecond("stickers.changed")).isNotNull();
        }
        assertThat(mine(ben).path("favorites").get(0).path("url").asString())
            .as("新收藏的在最前面").isEqualTo(ann.get("/api/stickers").json().path("favorites").get(0).path("url").asString());
    }

    @Test
    void editorsRunCompanyPacksAndEveryoneElseUsesThem() throws Exception {
        var admin = companyAdmin();
        var ben = employee("Ben");
        var cat = employee("Cat");
        var benId = idOf(ben);
        assertThat(mine(admin).path("canEdit").asBoolean()).as("管理员自己就能管").isTrue();

        // 普通员工不能建公司包，也不能设编辑
        assertThat(ben.post("/api/stickers/packs", Map.of("name", "Kunzz")).code()).isEqualTo("not_sticker_editor");
        assertThat(ben.put("/api/stickers/editors/" + benId, Map.of()).status()).isEqualTo(403);
        assertThat(ben.get("/api/stickers/editors").status()).isEqualTo(403);

        // 管理员把 Ben 设成贴纸编辑（他收到 stickers.changed，重新拉就能编辑了）
        try (var benSocket = StompTestClient.connect(port, ben)) {
            assertThat(admin.put("/api/stickers/editors/" + benId, Map.of()).status()).isEqualTo(204);
            assertThat(benSocket.withinOneSecond("stickers.changed")).isNotNull();
        }
        assertThat(admin.get("/api/stickers/editors").json().path("userIds").toString()).contains(benId);
        assertThat(mine(ben).path("canEdit").asBoolean()).isTrue();
        assertThat(admin.put("/api/stickers/editors/" + UUID.randomUUID(), Map.of()).code()).isEqualTo("user_not_found");

        // Ben 建一个包：是草稿，Cat 看不到、碰不到
        var created = ben.post("/api/stickers/packs", Map.of("name", "  Kunzz 表情  "));
        assertThat(created.status()).as(created.body()).isEqualTo(201);
        assertThat(created.json().path("name").asString()).isEqualTo("Kunzz 表情");
        assertThat(created.json().path("published").asBoolean()).isFalse();
        var pack = created.json().path("id").asString();
        var up = ben.upload("/api/stickers/packs/" + pack + "/stickers", "s.png", "image/png", png(400, 400));
        assertThat(up.status()).as(up.body()).isEqualTo(201);
        var gif = ben.upload("/api/stickers/packs/" + pack + "/stickers", "a.gif", "image/gif", animatedGif());
        var stickerId = up.json().path("id").asString();
        assertThat(ids(companyPack(ben, pack).path("stickers")))
            .as("公司包新加的在后面").containsExactly(stickerId, gif.json().path("id").asString());
        assertThat(companyPack(cat, pack)).isNull();
        assertThat(cat.patch("/api/stickers/packs/" + pack, Map.of("name", "x")).status()).isEqualTo(404);
        assertThat(cat.post("/api/stickers/" + stickerId + "/saved", Map.of()).status()).isEqualTo(404);
        var chat = openChat(cat, ben);
        assertThat(sendSticker(cat, chat, stickerId).code()).isEqualTo("invalid_sticker");

        // 发布：全公司都有了（推 stickers.changed），Cat 能用、能收藏，改不了
        try (var catSocket = StompTestClient.connect(port, cat)) {
            var published = ben.patch("/api/stickers/packs/" + pack, Map.of("published", true));
            assertThat(published.status()).as(published.body()).isEqualTo(200);
            assertThat(published.json().path("published").asBoolean()).isTrue();
            assertThat(catSocket.withinOneSecond("stickers.changed")).isNotNull();
        }
        var seen = companyPack(cat, pack);
        assertThat(seen).isNotNull();
        assertThat(seen.path("hidden").asBoolean()).isFalse();
        assertThat(seen.path("stickers")).hasSize(2);
        assertThat(sendSticker(cat, chat, stickerId).status()).isEqualTo(201);
        assertThat(cat.post("/api/stickers/" + stickerId + "/saved", Map.of()).status()).isEqualTo(200);
        assertThat(cat.patch("/api/stickers/packs/" + pack, Map.of("name", "x")).code()).isEqualTo("not_sticker_editor");
        assertThat(cat.upload("/api/stickers/packs/" + pack + "/stickers", "s.png", "image/png", png(10, 10)).code())
            .isEqualTo("not_sticker_editor");
        assertThat(cat.post("/api/stickers/packs/" + pack + "/stickers/delete", Map.of("ids", List.of(stickerId)))
            .status()).isEqualTo(403);
        assertThat(cat.delete("/api/stickers/packs/" + pack).status()).isEqualTo(403);

        // Cat 隐藏它，只影响自己
        assertThat(cat.put("/api/stickers/packs/" + pack + "/hidden", Map.of("hidden", true)).status()).isEqualTo(204);
        assertThat(companyPack(cat, pack).path("hidden").asBoolean()).isTrue();
        assertThat(companyPack(ben, pack).path("hidden").asBoolean()).isFalse();
        assertThat(cat.put("/api/stickers/packs/" + pack + "/hidden", Map.of("hidden", false)).status()).isEqualTo(204);
        assertThat(companyPack(cat, pack).path("hidden").asBoolean()).isFalse();

        // 编辑排公司包的顺序：要列出公司全部的包
        var all = ids(mine(ben).path("company"));
        var reversed = new ArrayList<>(all);
        Collections.reverse(reversed);
        assertThat(ben.put("/api/stickers/packs/order", Map.of("ids", reversed)).status()).isEqualTo(204);
        assertThat(ids(mine(ben).path("company"))).containsExactlyElementsOf(reversed);
        assertThat(ben.put("/api/stickers/packs/order", Map.of("ids", List.of(pack, UUID.randomUUID().toString())))
            .code()).isEqualTo("invalid_order");
        assertThat(cat.put("/api/stickers/packs/order", Map.of("ids", reversed)).code()).isEqualTo("not_sticker_editor");

        // 取消编辑：Ben 改不了了；管理员删包，大家的面板里都没了，Cat 收藏的那份还在
        assertThat(admin.delete("/api/stickers/editors/" + benId).status()).isEqualTo(204);
        assertThat(ben.patch("/api/stickers/packs/" + pack, Map.of("name", "y")).code()).isEqualTo("not_sticker_editor");
        assertThat(admin.delete("/api/stickers/packs/" + pack).status()).isEqualTo(204);
        assertThat(companyPack(cat, pack)).isNull();
        assertThat(mine(cat).path("favorites")).hasSize(1);
    }

    @Test
    void aPackCanBeJustForChosenPeopleDepartmentsAndTeams() throws Exception {
        var admin = companyAdmin();
        var ann = employee("Ann");
        var ben = employee("Ben");
        var cat = employee("Cat");
        var dan = employee("Dan");
        var eve = employee("Eve");
        // Ben 在一个部门里，Cat 在一个团队里
        var tag = UUID.randomUUID().toString().substring(0, 8);
        var dept = admin.post("/api/admin/departments", Map.of("nameZh", "贴纸部" + tag, "nameEn", "")).json().path("id").asString();
        assertThat(admin.put("/api/admin/employees/" + idOf(ben) + "/profile", Map.of("department", "贴纸部" + tag)).status())
            .isEqualTo(200);
        var team = createTeam("贴纸团队", null, cat);

        var pack = admin.post("/api/stickers/packs", Map.of("name", "只给几个人")).json().path("id").asString();
        var sticker = admin.upload("/api/stickers/packs/" + pack + "/stickers", "s.png", "image/png", png(40, 40))
            .json().path("id").asString();

        // 名单里有这个部门、这个团队、这几个人
        var options = admin.get("/api/stickers/audience-options");
        assertThat(options.status()).as(options.body()).isEqualTo(200);
        assertThat(options.json().path("departments").toString()).contains(dept);
        assertThat(options.json().path("teams").toString()).contains(team);
        assertThat(options.json().path("people").toString()).contains(idOf(ann));
        assertThat(ann.get("/api/stickers/audience-options").code()).isEqualTo("not_sticker_editor");

        // 选给 Ann、Ben 的部门、Cat 的团队；别的公司的、乱填的 id 不行
        var bad = admin.patch("/api/stickers/packs/" + pack, Map.of("everyone", false,
            "audience", Map.of("userIds", List.of(UUID.randomUUID().toString()))));
        assertThat(bad.code()).isEqualTo("invalid_audience");
        var set = admin.patch("/api/stickers/packs/" + pack, Map.of("published", true, "everyone", false,
            "audience", Map.of("userIds", List.of(idOf(ann)), "departmentIds", List.of(dept), "teamIds", List.of(team))));
        assertThat(set.status()).as(set.body()).isEqualTo(200);
        assertThat(set.json().path("everyone").asBoolean()).isFalse();
        assertThat(set.json().path("audience").path("teamIds").toString()).contains(team);

        for (var chosen : List.of(ann, ben, cat)) {
            var seen = companyPack(chosen, pack);
            assertThat(seen).as("选上的人面板里有").isNotNull();
            assertThat(seen.path("audience").isNull()).as("普通人看不到选给了谁").isTrue();
        }
        // 没选上的：面板里没有，不能直接发、不能隐藏；看到别人发的能收藏那一张
        assertThat(companyPack(dan, pack)).isNull();
        var chat = openChat(dan, ann);
        assertThat(sendSticker(dan, chat, sticker).code()).isEqualTo("invalid_sticker");
        assertThat(dan.put("/api/stickers/packs/" + pack + "/hidden", Map.of("hidden", true)).status()).isEqualTo(404);
        assertThat(sendSticker(ann, chat, sticker).status()).isEqualTo(201);
        var saved = dan.post("/api/stickers/" + sticker + "/saved", Map.of());
        assertThat(saved.status()).as(saved.body()).isEqualTo(200);
        assertThat(sendSticker(dan, chat, saved.json().path("id").asString()).status()).isEqualTo(201);

        // 后来进了这个部门、团队的人自动能用；改回全公司大家都有
        var other = admin.post("/api/admin/departments", Map.of("nameZh", "别的部" + tag, "nameEn", "")).json().path("id").asString();
        assertThat(admin.put("/api/admin/employees/" + idOf(eve) + "/profile", Map.of("departmentIds", List.of(other, dept))).status())
            .isEqualTo(200);
        assertThat(companyPack(eve, pack)).as("不是主部门也算").isNotNull();
        assertThat(admin.patch("/api/stickers/packs/" + pack, Map.of("everyone", true)).status()).isEqualTo(200);
        assertThat(companyPack(dan, pack)).isNotNull();
    }

    @Test
    void anotherCompanysPacksStayOut() {
        var b = "b" + UUID.randomUUID().toString().substring(0, 8);
        var admin = companyAdmin();
        var pack = admin.post("/api/stickers/packs", Map.of("name", "只给 kunzz")).json().path("id").asString();
        assertThat(admin.patch("/api/stickers/packs/" + pack, Map.of("published", true)).status()).isEqualTo(200);

        var stranger = otherCompanyAdmin(b);
        assertThat(companyPack(stranger, pack)).isNull();
        assertThat(mine(stranger).path("canEdit").asBoolean()).isTrue();
        assertThat(stranger.patch("/api/stickers/packs/" + pack, Map.of("name", "x")).status()).isEqualTo(404);
        assertThat(stranger.put("/api/stickers/packs/" + pack + "/hidden", Map.of("hidden", true)).status())
            .isEqualTo(404);
        assertThat(stranger.put("/api/stickers/editors/" + idOf(employee("Ben")), Map.of()).code())
            .isEqualTo("user_not_found");
    }

    /** 另一家公司（code 是 b）的管理员 */
    private ApiClient otherCompanyAdmin(String code) {
        var email = uniqueEmail("b-admin");
        var id = accounts.elsewhere(code, email, "B Admin");
        accounts.makeSuperadmin(id);
        return signedIn(email);
    }

    @Test
    void stickerMessagesStayAfterTheStickerIsGone() throws Exception {
        var ann = employee("Ann");
        var ben = employee("Ben");
        var chat = openChat(ann, ben);
        var sticker = favorite(ann);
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

        // 同事收藏里的贴纸也能直接发（他发过的大家都看得到）
        assertThat(sendSticker(ben, chat, stickerId).status()).isEqualTo(201);

        // 贴纸删了，已经发出的消息照样显示，再发就不行
        var pack = sticker.path("packId").asString();
        assertThat(ann.post("/api/stickers/packs/" + pack + "/stickers/delete", Map.of("ids", List.of(stickerId)))
            .status()).isEqualTo(204);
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
}
