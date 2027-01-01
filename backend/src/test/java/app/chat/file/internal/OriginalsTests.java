package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.file.FileStorage;
import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.JsonNode;

/** 图片、视频到期只留压缩版（ADR-0045）；勾了「原图」的、压缩版不见了的一直留着原片 */
class OriginalsTests extends IntegrationTest {

    /** 3000×1500 的杂色截图，几 MB：一定会做压缩版 */
    private static byte[] big;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    Originals originals;

    @Autowired
    FileStorage storage;

    @BeforeAll
    static void draw() throws Exception {
        var image = new BufferedImage(3000, 1500, BufferedImage.TYPE_INT_RGB);
        var random = new Random(5);
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                image.setRGB(x, y, random.nextInt(0x1000000));
            }
        }
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        big = out.toByteArray();
    }

    private record Chat(ApiClient me, ApiClient other, String id) {
    }

    private Chat chat() {
        var me = signedUp(uniqueEmail("orig-a"), "Sender");
        var other = signedUp(uniqueEmail("orig-b"), "Reader");
        var res = me.post("/api/chats", Map.of("userIds", List.of(other.get("/api/me").json().path("id").asString())));
        assertThat(res.status()).isIn(200, 201);
        return new Chat(me, other, res.json().path("id").asString());
    }

    /** 传一张大图发出去，等压缩版做好；返回消息 */
    private JsonNode sendPhoto(Chat c, String name, boolean keepOriginals) throws Exception {
        var up = c.me().upload("/api/conversations/" + c.id() + "/attachments", name, "image/png", big);
        assertThat(up.status()).as(up.body()).isEqualTo(201);
        var body = new HashMap<String, Object>(Map.of("clientMsgId", UUID.randomUUID().toString(), "body", "",
            "attachmentIds", List.of(up.json().path("id").asString())));
        if (keepOriginals) {
            body.put("keepOriginals", true);
        }
        var sent = c.me().post("/api/conversations/" + c.id() + "/messages", body);
        assertThat(sent.status()).as(sent.body()).isEqualTo(201);
        for (int i = 0; i < 120 && !"done".equals(column(attachmentId(sent.json()), "play_state")); i++) {
            Thread.sleep(250);
        }
        assertThat(column(attachmentId(sent.json()), "play_state")).isEqualTo("done");
        return sent.json();
    }

    private static String attachmentId(JsonNode message) {
        return message.path("attachments").get(0).path("id").asString();
    }

    private String column(String id, String name) {
        return jdbc.sql("SELECT " + name + "::text FROM attachments WHERE id = :id").param("id", UUID.fromString(id))
            .query((rs, i) -> java.util.Optional.ofNullable(rs.getString(1))).single().orElse(null);
    }

    /** 当作已经过了 7 天 */
    private void expire(String... ids) {
        for (var id : ids) {
            jdbc.sql("UPDATE attachments SET original_until = now() - interval '1 minute' WHERE id = :id AND original_until IS NOT NULL")
                .param("id", UUID.fromString(id)).update();
        }
    }

    private JsonNode shown(Chat c, String messageId) {
        for (var m : c.other().get("/api/conversations/" + c.id() + "/messages").json().path("messages")) {
            if (m.path("id").asString().equals(messageId)) {
                return m;
            }
        }
        throw new AssertionError("message not found");
    }

    @Test
    void afterAWeekOnlyTheCompressedPhotoIsLeftAndEveryoneSeesItsSize() throws Exception {
        var c = chat();
        var message = sendPhoto(c, "截图.png", false);
        var id = attachmentId(message);
        var days = jdbc.sql("SELECT extract(epoch FROM original_until - now()) / 86400 FROM attachments WHERE id = :id")
            .param("id", UUID.fromString(id)).query(Double.class).single();
        assertThat(days).isBetween(6.9, 7.0);
        // 没到期的不动
        originals.dropExpired();
        assertThat(c.other().download("/api/files/" + id).body()).isEqualTo(big);

        var view = c.other().download("/api/files/" + id + "/play").body();
        var oldFile = storage.localPath(column(id, "object_key"));
        expire(id);
        originals.dropExpired();

        assertThat(oldFile).doesNotExist();
        var download = c.other().download("/api/files/" + id);
        assertThat(download.body()).isEqualTo(view);
        assertThat(download.headers().firstValue("Content-Type")).hasValue("image/jpeg");
        assertThat(c.other().download("/api/files/" + id + "/play").body()).isEqualTo(view);
        assertThat(c.other().download("/api/files/" + id + "/thumbnail").statusCode()).isEqualTo(200);
        var now = shown(c, message.path("id").asString());
        assertThat(now.path("updatedSeq").asLong()).isGreaterThan(message.path("updatedSeq").asLong());
        assertThat(now.path("editedAt").isNull()).isTrue();
        var a = now.path("attachments").get(0);
        assertThat(a.path("compressed").asBoolean()).isTrue();
        assertThat(a.path("fileName").asString()).isEqualTo("截图.jpg");
        assertThat(a.path("mimeType").asString()).isEqualTo("image/jpeg");
        assertThat(a.path("size").asLong()).isEqualTo(view.length);
        assertThat(a.path("width").asInt()).isEqualTo(2560);
        assertThat(a.path("height").asInt()).isEqualTo(1280);
        assertThat(a.has("originalUntil")).isFalse();
    }

    @Test
    void sendingTheOriginalKeepsItAndSoDoForwardsOfIt() throws Exception {
        var c = chat();
        var message = sendPhoto(c, "print.png", true);
        var id = attachmentId(message);
        assertThat(column(id, "original_until")).isNull();
        var forwarded = c.other().post("/api/messages/" + message.path("id").asString() + "/forward",
            Map.of("conversationIds", List.of(c.id()))).json().path("messages").get(0);
        assertThat(column(attachmentId(forwarded), "original_until")).isNull();
        assertThat(column(attachmentId(forwarded), "keep_original")).isEqualTo("true");

        expire(id, attachmentId(forwarded));
        originals.dropExpired();
        assertThat(c.other().download("/api/files/" + id).body()).isEqualTo(big);
        assertThat(c.other().download("/api/files/" + attachmentId(forwarded)).body()).isEqualTo(big);
    }

    /** 转发的和原来的同一天到期；存到「文件」里的原片不受影响 */
    @Test
    void forwardsExpireWithTheOriginalButCopiesInMyFilesStay() throws Exception {
        var c = chat();
        var message = sendPhoto(c, "a.png", false);
        var id = attachmentId(message);
        var saved = c.other().post("/api/drive/saved", Map.of("attachmentId", id));
        assertThat(saved.status()).as(saved.body()).isIn(200, 201);
        var forwarded = attachmentId(c.other().post("/api/messages/" + message.path("id").asString() + "/forward",
            Map.of("conversationIds", List.of(c.id()))).json().path("messages").get(0));
        assertThat(column(forwarded, "original_until")).isEqualTo(column(id, "original_until"));

        expire(id, forwarded);
        originals.dropExpired();
        assertThat(c.other().download("/api/files/" + forwarded).body().length).isLessThan(big.length);
        assertThat(c.other().download("/api/drive/items/" + saved.json().path("id").asString() + "/content").body())
            .isEqualTo(big);
    }

    /** 视频：.MOV 换成播放版的 .mp4，画面宽高不变（只用来定比例）。播放版直接放进去，不靠本机装没装 ffmpeg */
    @Test
    void anExpiredVideoBecomesItsPlayVersion() throws Exception {
        var c = chat();
        var original = new byte[40_000];
        System.arraycopy(new byte[] {0, 0, 0, 20, 'f', 't', 'y', 'p', 'q', 't', ' ', ' '}, 0, original, 0, 12);
        var up = c.me().upload("/api/conversations/" + c.id() + "/attachments", "IMG_1.MOV", "video/quicktime", original);
        assertThat(up.status()).as(up.body()).isEqualTo(201);
        assertThat(up.json().path("mimeType").asString()).isEqualTo("video/quicktime");
        var id = up.json().path("id").asString();
        var message = c.me().post("/api/conversations/" + c.id() + "/messages", Map.of("clientMsgId", UUID.randomUUID().toString(),
            "body", "", "attachmentIds", List.of(id))).json();
        // 本机装了 ffmpeg 时会去转这个假视频，转不出来：等它放下再放播放版
        for (int i = 0; i < 120 && "pending".equals(column(id, "play_state")); i++) {
            Thread.sleep(250);
        }
        var played = "play version".getBytes();
        var key = storage.newKey();
        storage.store(key, new java.io.ByteArrayInputStream(played), 100);
        jdbc.sql("""
                UPDATE attachments SET play_key = :key, play_size = :size, play_state = 'done', width = 3840, height = 2160,
                                       original_until = now() - interval '1 minute' WHERE id = :id
                """).param("key", key).param("size", played.length).param("id", UUID.fromString(id)).update();

        originals.dropExpired();

        var download = c.other().download("/api/files/" + id);
        assertThat(download.body()).isEqualTo(played);
        assertThat(download.headers().firstValue("Content-Type")).hasValue("video/mp4");
        var a = shown(c, message.path("id").asString()).path("attachments").get(0);
        assertThat(a.path("fileName").asString()).isEqualTo("IMG_1.mp4");
        assertThat(a.path("width").asInt()).isEqualTo(3840);
        assertThat(a.path("compressed").asBoolean()).isTrue();
    }

    /** 压缩版的文件不见了、不完整：不能删原片 */
    @Test
    void theOriginalStaysWhenTheCompressedFileIsBroken() throws Exception {
        var c = chat();
        var id = attachmentId(sendPhoto(c, "b.png", false));
        var view = storage.localPath(column(id, "play_key"));
        Files.write(view, new byte[] {1, 2, 3});
        expire(id);
        originals.dropExpired();
        assertThat(c.other().download("/api/files/" + id).body()).isEqualTo(big);
        assertThat(column(id, "keep_original")).isEqualTo("true");
    }
}
