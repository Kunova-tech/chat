package app.chat.file;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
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

/** 冲刺 4 的文件验收：25 MB 一个请求能传、大文件分片传（最多 2 GB）、非成员打不开（私聊 404）、没发出去的附件只有自己看得到、撤回删文件。 */
class FileFlowTests extends IntegrationTest {

    private static final int MB = 1024 * 1024;

    record Team(String id, ApiClient admin, ApiClient member, String memberId, ApiClient outsider, String general) {
    }

    /** 管理员、成员、另一个成员（outsider，用来测不在某个会话里的人） */
    private Team team() {
        var admin = signedUp(uniqueEmail("admin"), "Admin");
        var member = signedUp(uniqueEmail("member"), "Member");
        var outsider = signedUp(uniqueEmail("outsider"), "Outsider");
        var teamId = createTeam("Files", admin, member, outsider);
        String general = null;
        for (var c : admin.get("/api/teams/" + teamId + "/conversations").json()) {
            if (c.path("isDefault").asBoolean()) {
                general = c.path("id").asString();
            }
        }
        return new Team(teamId, admin, member, me(member), outsider, general);
    }

    private static String me(ApiClient client) {
        return client.get("/api/me").json().path("id").asString();
    }

    private static String dm(Team t) {
        var res = t.admin().post("/api/chats", Map.of("userIds", List.of(t.memberId())));
        assertThat(res.status()).isIn(200, 201);
        return res.json().path("id").asString();
    }

    private static byte[] png(int width, int height) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(Color.ORANGE);
        g.fillRect(0, 0, width, height);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    private static JsonNode upload(ApiClient client, String conversationId, String name, String type, byte[] content) {
        var res = client.upload("/api/conversations/" + conversationId + "/attachments", name, type, content);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static JsonNode sendWith(ApiClient client, String conversationId, String body, String... attachmentIds) {
        var res = client.post("/api/conversations/" + conversationId + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", body, "attachmentIds", List.of(attachmentIds)));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    @Test
    void imagesGetSizeAndThumbnailAndOtherMembersCanOpenThem() throws Exception {
        var t = team();
        var uploaded = upload(t.admin(), t.general(), "photo.png", "image/png", png(1600, 900));
        assertThat(uploaded.path("image").asBoolean()).isTrue();
        assertThat(uploaded.path("mimeType").asString()).isEqualTo("image/png");
        assertThat(uploaded.path("width").asInt()).isEqualTo(1600);
        assertThat(uploaded.path("height").asInt()).isEqualTo(900);
        assertThat(uploaded.path("thumbnail").asBoolean()).isTrue();
        var id = uploaded.path("id").asString();

        var message = sendWith(t.admin(), t.general(), "", id);
        assertThat(message.path("body").asString()).isEmpty();
        assertThat(message.path("attachments").get(0).path("id").asString()).isEqualTo(id);
        assertThat(message.path("attachments").get(0).path("fileName").asString()).isEqualTo("photo.png");

        var original = t.member().download("/api/files/" + id);
        assertThat(original.statusCode()).isEqualTo(200);
        assertThat(original.headers().firstValue("Content-Type")).hasValue("image/png");
        assertThat(original.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
        assertThat(original.headers().firstValue("Content-Disposition").orElseThrow()).startsWith("inline");

        var thumbnail = t.member().download("/api/files/" + id + "/thumbnail");
        assertThat(thumbnail.statusCode()).isEqualTo(200);
        var small = ImageIO.read(new ByteArrayInputStream(thumbnail.body()));
        assertThat(Math.max(small.getWidth(), small.getHeight())).isEqualTo(480);
        assertThat(small.getWidth()).isGreaterThan(small.getHeight());

        // 消息列表里也带着附件
        var page = t.member().get("/api/conversations/" + t.general() + "/messages").json();
        assertThat(page.path("messages").get(0).path("attachments").size()).isEqualTo(1);
    }

    @Test
    void aReplyToAPhotoCarriesThePhotoInItsQuote() throws Exception {
        var t = team();
        var id = upload(t.admin(), t.general(), "photo.png", "image/png", png(200, 100)).path("id").asString();
        var photo = sendWith(t.admin(), t.general(), "", id);

        var res = t.member().post("/api/conversations/" + t.general() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "好看", "replyToId", photo.path("id").asString()));
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var quoted = res.json().path("replyTo").path("attachment");
        assertThat(quoted.path("id").asString()).isEqualTo(id);
        assertThat(quoted.path("image").asBoolean()).isTrue();

        // 拉消息列表时也带着
        var page = t.member().get("/api/conversations/" + t.general() + "/messages").json().path("messages");
        var reply = page.get(page.size() - 1);
        assertThat(reply.path("replyTo").path("attachment").path("id").asString()).isEqualTo(id);

        // 回复文字消息时没有这个字段
        var text = sendWith(t.admin(), t.general(), "文字");
        var plain = t.member().post("/api/conversations/" + t.general() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "嗯", "replyToId", text.path("id").asString()));
        assertThat(plain.json().path("replyTo").has("attachment")).isFalse();
    }

    /** 看大图时转发一张：只带这张图，不带正文和同一条里的别的图 */
    @Test
    void forwardingOnePhotoOfAMessageCopiesOnlyThatPhoto() throws Exception {
        var t = team();
        var a = upload(t.admin(), t.general(), "a.png", "image/png", png(20, 10)).path("id").asString();
        var b = upload(t.admin(), t.general(), "b.png", "image/png", png(30, 10)).path("id").asString();
        var message = sendWith(t.admin(), t.general(), "两张图", a, b).path("id").asString();

        var res = t.member().post("/api/messages/" + message + "/forward",
            Map.of("conversationIds", List.of(dm(t)), "attachmentId", b));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var sent = res.json().path("messages").get(0);
        assertThat(sent.path("body").asString()).isEmpty();
        assertThat(sent.path("attachments")).hasSize(1);
        assertThat(sent.path("attachments").get(0).path("fileName").asString()).isEqualTo("b.png");
        assertThat(sent.path("attachments").get(0).path("id").asString()).isNotEqualTo(b);
        assertThat(sent.path("forwardedFrom").path("senderId").asString()).isEqualTo(me(t.admin()));

        // 别的消息里的附件不行
        var other = upload(t.admin(), t.general(), "c.png", "image/png", png(10, 10)).path("id").asString();
        sendWith(t.admin(), t.general(), "", other);
        var wrong = t.member().post("/api/messages/" + message + "/forward",
            Map.of("conversationIds", List.of(dm(t)), "attachmentId", other));
        assertThat(wrong.status()).isEqualTo(400);
        assertThat(wrong.json().path("code").asString()).isEqualTo("invalid_attachment");
    }

    /** 转发的和原来的在硬盘上是同一份：删掉原来那条，转发出去的原图和小图照样能看 */
    @Test
    void aForwardedPhotoStaysAfterTheOriginalMessageIsDeleted() throws Exception {
        var t = team();
        var bytes = png(1200, 800);
        var id = upload(t.admin(), t.general(), "a.png", "image/png", bytes).path("id").asString();
        var message = sendWith(t.admin(), t.general(), "", id).path("id").asString();
        var res = t.member().post("/api/messages/" + message + "/forward", Map.of("conversationIds", List.of(dm(t))));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        var copy = res.json().path("messages").get(0).path("attachments").get(0).path("id").asString();
        var thumb = t.member().download("/api/files/" + copy + "/thumbnail").body();

        assertThat(t.admin().delete("/api/messages/" + message).status()).isLessThan(300);

        assertThat(t.member().download("/api/files/" + id).statusCode()).isEqualTo(404);
        assertThat(t.member().download("/api/files/" + copy).body()).isEqualTo(bytes);
        assertThat(t.member().download("/api/files/" + copy + "/thumbnail").body()).isEqualTo(thumb);
    }

    @Test
    void voiceMessagesKeepTheirLengthAndWaveformAndMustBeAudio() {
        var t = team();
        // webm 的文件头（EBML），后面随便填
        var webm = new byte[2048];
        webm[0] = 0x1A;
        webm[1] = 0x45;
        webm[2] = (byte) 0xDF;
        webm[3] = (byte) 0xA3;
        var conversation = dm(t);
        var path = "/api/conversations/" + conversation + "/attachments?durationMs=12400&waveform=0123456789";
        var res = t.admin().upload(path, "voice.webm", "audio/webm", webm);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var uploaded = res.json();
        assertThat(uploaded.path("mimeType").asString()).isEqualTo("audio/webm");
        assertThat(uploaded.path("durationMs").asInt()).isEqualTo(12400);
        assertThat(uploaded.path("image").asBoolean()).isFalse();

        var message = sendWith(t.admin(), conversation, "", uploaded.path("id").asString());
        var voice = message.path("attachments").get(0);
        assertThat(voice.path("durationMs").asInt()).isEqualTo(12400);
        assertThat(voice.path("waveform").asString()).isEqualTo("0123456789");
        // 普通文件没有时长
        var file = upload(t.admin(), conversation, "notes.txt", "text/plain", "hi".getBytes(StandardCharsets.UTF_8));
        assertThat(file.path("durationMs").isNull()).isTrue();

        // 不是音频、时长不对：400 invalid_voice
        var notAudio = t.admin().upload("/api/conversations/" + conversation + "/attachments?durationMs=1000",
            "voice.webm", "audio/webm", "<html>".getBytes(StandardCharsets.UTF_8));
        assertThat(notAudio.status()).isEqualTo(400);
        assertThat(notAudio.json().path("code").asString()).isEqualTo("invalid_voice");
        var tooLong = t.admin().upload("/api/conversations/" + conversation + "/attachments?durationMs=600000",
            "voice.webm", "audio/webm", webm);
        assertThat(tooLong.status()).isEqualTo(400);
        // 波形格式不对就不要波形，语音照样能发
        var oddWave = t.admin().upload("/api/conversations/" + conversation + "/attachments?durationMs=900&waveform=abc",
            "voice.webm", "audio/webm", webm);
        assertThat(oddWave.status()).isEqualTo(201);
        assertThat(oddWave.json().path("waveform").isNull()).isTrue();
    }

    @Test
    void roundVideoMessagesAreMarkedAndMustBeShortVideos() {
        var t = team();
        var mp4 = new byte[4096];
        System.arraycopy("\0\0\0\u0018ftypisom".getBytes(StandardCharsets.ISO_8859_1), 0, mp4, 0, 12);
        var conversation = dm(t);
        var base = "/api/conversations/" + conversation + "/attachments";
        var res = t.admin().upload(base + "?roundMs=7200", "round.mp4", "video/mp4", mp4);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        assertThat(res.json().path("round").asBoolean()).isTrue();
        // 这个假视频服务器量不出时长：用录的那端量好的
        assertThat(res.json().path("videoMs").asInt()).isEqualTo(7200);

        var message = sendWith(t.admin(), conversation, "", res.json().path("id").asString());
        var round = message.path("attachments").get(0);
        assertThat(round.path("round").asBoolean()).isTrue();
        assertThat(round.path("durationMs").isNull()).isTrue();
        // 会话列表写「[视频消息] 0:07」
        var preview = java.util.stream.StreamSupport.stream(t.admin().get("/api/chats").json().spliterator(), false)
            .filter(c -> c.path("id").asString().equals(conversation)).findFirst().orElseThrow().path("lastMessage");
        assertThat(preview.path("kind").asString()).isEqualTo("round");
        assertThat(preview.path("text").asString()).isEqualTo("0:07");
        // 普通视频不是圆形的
        assertThat(upload(t.admin(), conversation, "clip.mp4", "video/mp4", mp4).path("round").asBoolean()).isFalse();

        // 不是视频、太长、和语音一起：400 invalid_round
        var notVideo = t.admin().upload(base + "?roundMs=1000", "round.mp4", "video/mp4",
            "<html>".getBytes(StandardCharsets.UTF_8));
        assertThat(notVideo.status()).isEqualTo(400);
        assertThat(notVideo.json().path("code").asString()).isEqualTo("invalid_round");
        assertThat(t.admin().upload(base + "?roundMs=120000", "round.mp4", "video/mp4", mp4).status()).isEqualTo(400);
        assertThat(t.admin().upload(base + "?roundMs=1000&durationMs=1000", "round.mp4", "video/mp4", mp4).status())
            .isEqualTo(400);
    }

    @Test
    void videosPlayInThePageAndCanBeSeekedWithRange() {
        var t = team();
        // mp4 的文件头：前 4 字节是长度，接着 ftyp 和品牌
        var mp4 = new byte[4096];
        System.arraycopy("\0\0\0\u0018ftypisom".getBytes(StandardCharsets.ISO_8859_1), 0, mp4, 0, 12);
        for (int i = 12; i < mp4.length; i++) {
            mp4[i] = (byte) i;
        }
        var uploaded = upload(t.admin(), t.general(), "clip.mp4", "video/mp4", mp4);
        assertThat(uploaded.path("mimeType").asString()).isEqualTo("video/mp4");
        assertThat(uploaded.path("image").asBoolean()).isFalse();
        // 只有文件头像视频、截不出画面：没有封面，照样能发能播
        assertThat(uploaded.path("thumbnail").asBoolean()).isFalse();
        var id = uploaded.path("id").asString();
        sendWith(t.admin(), t.general(), "", id);

        var whole = t.member().download("/api/files/" + id);
        assertThat(whole.statusCode()).isEqualTo(200);
        assertThat(whole.headers().firstValue("Content-Type")).hasValue("video/mp4");
        assertThat(whole.headers().firstValue("Content-Disposition").orElseThrow()).startsWith("inline");
        assertThat(whole.headers().firstValue("X-Content-Type-Options")).hasValue("nosniff");
        assertThat(whole.headers().firstValue("Accept-Ranges")).hasValue("bytes");
        assertThat(whole.body()).hasSize(4096);

        // 拖进度条：只要中间一段
        var part = t.member().download("/api/files/" + id, "bytes=100-199");
        assertThat(part.statusCode()).isEqualTo(206);
        assertThat(part.headers().firstValue("Content-Range")).hasValue("bytes 100-199/4096");
        assertThat(part.body()).hasSize(100);
        assertThat(part.body()[0]).isEqualTo(mp4[100]);

        // 扩展名是 .mp4、内容却不是视频：当普通文件下载
        var fake = upload(t.admin(), t.general(), "fake.mp4", "video/mp4", "<html>".getBytes(StandardCharsets.UTF_8));
        assertThat(fake.path("mimeType").asString()).isEqualTo("application/octet-stream");
        sendWith(t.admin(), t.general(), "", fake.path("id").asString());
        var fakeDownload = t.member().download("/api/files/" + fake.path("id").asString());
        assertThat(fakeDownload.headers().firstValue("Content-Disposition").orElseThrow()).startsWith("attachment");
        // 只有声音的 mp4（.m4a）不当视频
        var m4a = new byte[64];
        System.arraycopy("\0\0\0\u0018ftypM4A ".getBytes(StandardCharsets.ISO_8859_1), 0, m4a, 0, 12);
        assertThat(upload(t.admin(), t.general(), "song.m4a", "audio/mp4", m4a).path("mimeType").asString())
            .isEqualTo("audio/mp4");

        // 页面里播放的地址：没有播放版（转不出来、没装 ffmpeg）就是原片，也能拖进度条
        var play = t.member().download("/api/files/" + id + "/play");
        assertThat(play.statusCode()).isEqualTo(200);
        assertThat(play.headers().firstValue("Content-Type")).hasValue("video/mp4");
        assertThat(play.headers().firstValue("Content-Disposition").orElseThrow()).startsWith("inline");
        assertThat(play.body()).isEqualTo(mp4);
        var playPart = t.member().download("/api/files/" + id + "/play", "bytes=100-199");
        assertThat(playPart.statusCode()).isEqualTo(206);
        assertThat(playPart.body()[0]).isEqualTo(mp4[100]);
        // 不是视频的：和下载一样当附件
        var fakePlay = t.member().download("/api/files/" + fake.path("id").asString() + "/play");
        assertThat(fakePlay.headers().firstValue("Content-Disposition").orElseThrow()).startsWith("attachment");
        // 看不到的人打不开
        var stranger = signedUp(uniqueEmail("stranger"), "Stranger");
        assertThat(stranger.download("/api/files/" + id + "/play").statusCode()).isEqualTo(404);
    }

    /**
     * 传原片、服务器转播放版：1440p 的 MPEG-4 视频转成 1080p 的 H.264 MP4，聊天里播放它；下载、转发后下载还是原片。
     * 要装了 ffmpeg（CI 和正式镜像里有）
     */
    @Test
    void aBigVideoIsUploadedAsItIsAndTheServerMakesASmallerOneToPlay(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir)
        throws Exception {
        assumeTrue(ffmpegInstalled(), "ffmpeg is not installed here");
        var source = dir.resolve("big.mp4");
        var made = new ProcessBuilder("ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-f", "lavfi",
            "-i", "testsrc=size=2560x1440:rate=30", "-t", "2", "-c:v", "mpeg4", "-q:v", "2", "-f", "mp4", source.toString())
            .redirectErrorStream(true).start();
        made.getInputStream().transferTo(java.io.OutputStream.nullOutputStream());
        assertThat(made.waitFor()).isZero();
        var original = java.nio.file.Files.readAllBytes(source);

        var t = team();
        var uploaded = upload(t.admin(), t.general(), "big.mp4", "video/mp4", original);
        var id = uploaded.path("id").asString();
        var message = sendWith(t.admin(), t.general(), "", id);

        // 后台转好以前播放的是原片（不让浏览器缓存）；转好以后是播放版
        java.net.http.HttpResponse<byte[]> play = null;
        for (int i = 0; i < 120; i++) {
            play = t.member().download("/api/files/" + id + "/play");
            if (play.headers().firstValue("Cache-Control").orElse("").contains("immutable")) {
                break;
            }
            assertThat(play.body()).isEqualTo(original);
            Thread.sleep(250);
        }
        assertThat(play.headers().firstValue("Cache-Control").orElseThrow()).contains("immutable");
        assertThat(play.headers().firstValue("Content-Type")).hasValue("video/mp4");
        assertThat(play.body()).isNotEqualTo(original);
        var played = dir.resolve("played.mp4");
        java.nio.file.Files.write(played, play.body());
        var info = new ProcessBuilder("ffmpeg", "-hide_banner", "-nostdin", "-i", played.toString())
            .redirectErrorStream(true).start();
        var printed = new String(info.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        info.waitFor();
        assertThat(printed).contains("Video: h264").contains("1920x1080");

        // 下载还是原片
        assertThat(t.member().download("/api/files/" + id).body()).isEqualTo(original);

        // 转发出去的：播放版跟着过去（不用再转），下载还是原片
        var forwarded = t.admin().post("/api/messages/" + message.path("id").asString() + "/forward",
            Map.of("conversationIds", List.of(dm(t))));
        assertThat(forwarded.status()).as(forwarded.body()).isEqualTo(200);
        var copy = forwarded.json().path("messages").get(0).path("attachments").get(0).path("id").asString();
        assertThat(copy).isNotEqualTo(id);
        var copyPlay = t.member().download("/api/files/" + copy + "/play");
        assertThat(copyPlay.headers().firstValue("Cache-Control").orElseThrow()).contains("immutable");
        assertThat(copyPlay.body()).isEqualTo(play.body());
        assertThat(t.member().download("/api/files/" + copy).body()).isEqualTo(original);

        // 存到网盘：播放版也跟着复制过去
        var saved = t.member().post("/api/drive/saved", Map.of("attachmentId", id));
        assertThat(saved.status()).as(saved.body()).isIn(200, 201);
        var savedId = saved.json().path("id").asString();
        assertThat(t.member().download("/api/drive/items/" + savedId + "/play").body()).isEqualTo(play.body());
        assertThat(t.member().download("/api/drive/items/" + savedId + "/content").body()).isEqualTo(original);
    }

    /** 不用转的小视频，目录（moov）在文件最后：播放版只把目录挪到最前面（iPhone 点开才快），画面、拍的方向不变，下载还是原片 */
    @Test
    void aSmallVideoWithItsIndexAtTheEndGetsACopyThatStartsRightAway(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir)
        throws Exception {
        assumeTrue(ffmpegInstalled(), "ffmpeg is not installed here");
        var plain = dir.resolve("plain.mp4");
        runFfmpeg("-f", "lavfi", "-i", "testsrc=size=640x360:rate=30", "-f", "lavfi", "-i", "sine", "-t", "2",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", plain.toString());
        // 竖着拍的：画面本身是横的，带一个「转 90 度」的标记
        var turned = dir.resolve("turned.mp4");
        runFfmpeg("-display_rotation", "90", "-i", plain.toString(), "-c", "copy", turned.toString());
        var original = java.nio.file.Files.readAllBytes(turned);
        assertThat(indexFirst(original)).isFalse();

        var t = team();
        var id = upload(t.admin(), t.general(), "small.mp4", "video/mp4", original).path("id").asString();
        sendWith(t.admin(), t.general(), "", id);

        var play = waitForPlayVersion(t.member(), "/api/files/" + id + "/play", original);
        assertThat(play.headers().firstValue("Content-Type")).hasValue("video/mp4");
        assertThat(indexFirst(play.body())).isTrue();
        assertThat(codecAndSize(dir, play.body())).contains("Video: h264").contains("640x360").contains("Audio: aac")
            .contains("rotation of 90");
        assertThat(t.member().download("/api/files/" + id).body()).isEqualTo(original);
    }

    private static void runFfmpeg(String... args) throws Exception {
        var command = new java.util.ArrayList<>(List.of("ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error"));
        command.addAll(List.of(args));
        var process = new ProcessBuilder(command).redirectErrorStream(true).start();
        var printed = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertThat(process.waitFor()).as(printed).isZero();
    }

    /** 目录（moov）在画面数据（mdat）前面 */
    private static boolean indexFirst(byte[] mp4) {
        var text = new String(mp4, StandardCharsets.ISO_8859_1);
        return text.indexOf("moov") < text.indexOf("mdat");
    }

    /** 大照片：服务器在后台做一份最长边 2560 的屏幕版，聊天里点开看它；下载、转发后下载还是原图。小图一直看原图 */
    @Test
    void aBigPhotoGetsASmallerScreenVersionAndDownloadsStayOriginal() throws Exception {
        // 4000×2400 的杂色照片：JPEG 压不小，几 MB
        var image = new BufferedImage(4000, 2400, BufferedImage.TYPE_INT_RGB);
        var random = new java.util.Random(7);
        for (int y = 0; y < image.getHeight(); y++) {
            for (int x = 0; x < image.getWidth(); x++) {
                image.setRGB(x, y, random.nextInt(0x1000000));
            }
        }
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "jpeg", bytes);
        var original = bytes.toByteArray();

        var t = team();
        var id = upload(t.admin(), t.general(), "photo.jpg", "image/jpeg", original).path("id").asString();
        var message = sendWith(t.admin(), t.general(), "", id);

        var view = waitForPlayVersion(t.member(), "/api/files/" + id + "/play", original);
        assertThat(view.headers().firstValue("Cache-Control").orElseThrow()).contains("immutable");
        assertThat(view.headers().firstValue("Content-Type")).hasValue("image/jpeg");
        assertThat(view.body().length).isLessThan(original.length);
        var shown = ImageIO.read(new ByteArrayInputStream(view.body()));
        assertThat(shown.getWidth()).isEqualTo(2560);
        assertThat(shown.getHeight()).isEqualTo(1536);
        assertThat(t.member().download("/api/files/" + id).body()).isEqualTo(original);

        // 转发出去的：屏幕版跟着过去
        var forwarded = t.admin().post("/api/messages/" + message.path("id").asString() + "/forward",
            Map.of("conversationIds", List.of(dm(t))));
        assertThat(forwarded.status()).as(forwarded.body()).isEqualTo(200);
        var copy = forwarded.json().path("messages").get(0).path("attachments").get(0).path("id").asString();
        assertThat(t.member().download("/api/files/" + copy + "/play").body()).isEqualTo(view.body());
        assertThat(t.member().download("/api/files/" + copy).body()).isEqualTo(original);

        // 小图不做：play 给的就是原图，可以一直缓存
        var small = png(300, 200);
        var smallId = upload(t.admin(), t.general(), "small.png", "image/png", small).path("id").asString();
        sendWith(t.admin(), t.general(), "", smallId);
        var smallPlay = t.member().download("/api/files/" + smallId + "/play");
        assertThat(smallPlay.body()).isEqualTo(small);
        assertThat(smallPlay.headers().firstValue("Cache-Control").orElseThrow()).contains("immutable");
    }

    /** 网盘里的视频也一样：存原片，服务器转播放版，预览放播放版；传了新版本就重新转。要装了 ffmpeg */
    @Test
    void aBigVideoInTheDriveAlsoGetsASmallerOneToPlay(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws Exception {
        assumeTrue(ffmpegInstalled(), "ffmpeg is not installed here");
        var first = testVideo(dir, "first.mp4", "testsrc");
        var second = testVideo(dir, "second.mp4", "testsrc2");
        var me = signedUp(uniqueEmail("drive-video"), "Drive Video");

        var uploaded = me.upload("/api/drive/files", "big.mp4", "video/mp4", first);
        assertThat(uploaded.status()).as(uploaded.body()).isEqualTo(201);
        var id = uploaded.json().path("id").asString();
        var played = waitForPlayVersion(me, "/api/drive/items/" + id + "/play", first);
        assertThat(played.headers().firstValue("Content-Type")).hasValue("video/mp4");
        assertThat(codecAndSize(dir, played.body())).contains("Video: h264").contains("1920x1080");
        assertThat(me.download("/api/drive/items/" + id + "/content").body()).isEqualTo(first);

        // 传了新版本：先放新的原片，再换成新的播放版（不是旧的）
        var version = me.upload("/api/drive/items/" + id + "/versions", "big.mp4", "video/mp4", second);
        assertThat(version.status()).as(version.body()).isIn(200, 201);
        var again = waitForPlayVersion(me, "/api/drive/items/" + id + "/play", second);
        assertThat(again.body()).isNotEqualTo(played.body());
        assertThat(me.download("/api/drive/items/" + id + "/content").body()).isEqualTo(second);

        // 别人看不到
        var stranger = signedUp(uniqueEmail("drive-stranger"), "Stranger");
        assertThat(stranger.download("/api/drive/items/" + id + "/play").statusCode()).isEqualTo(404);
    }

    /** ffmpeg 现做一个 2 秒的 1080p MPEG-4 视频（不是 H.264，一定会转） */
    private static byte[] testVideo(java.nio.file.Path dir, String name, String pattern) throws Exception {
        var file = dir.resolve(name);
        var made = new ProcessBuilder("ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-f", "lavfi",
            "-i", pattern + "=size=2560x1440:rate=30", "-t", "2", "-c:v", "mpeg4", "-q:v", "2", "-f", "mp4", file.toString())
            .redirectErrorStream(true).start();
        made.getInputStream().transferTo(java.io.OutputStream.nullOutputStream());
        assertThat(made.waitFor()).isZero();
        return java.nio.file.Files.readAllBytes(file);
    }

    /** 等到 play 给的不再是原片（后台转好了）；之前给的一定是原片 */
    private static java.net.http.HttpResponse<byte[]> waitForPlayVersion(ApiClient client, String path, byte[] original)
        throws InterruptedException {
        java.net.http.HttpResponse<byte[]> play = null;
        for (int i = 0; i < 120; i++) {
            play = client.download(path);
            assertThat(play.statusCode()).isEqualTo(200);
            if (!java.util.Arrays.equals(play.body(), original)) {
                return play;
            }
            Thread.sleep(250);
        }
        throw new AssertionError("no play version after 30 seconds: " + path);
    }

    /** ffmpeg -i 打出来的视频信息 */
    private static String codecAndSize(java.nio.file.Path dir, byte[] video) throws Exception {
        var file = dir.resolve(UUID.randomUUID() + ".mp4");
        java.nio.file.Files.write(file, video);
        var info = new ProcessBuilder("ffmpeg", "-hide_banner", "-nostdin", "-i", file.toString())
            .redirectErrorStream(true).start();
        var printed = new String(info.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        info.waitFor();
        return printed;
    }


    /** 发之前剪视频：剪头尾、裁画面、转、翻，得到一个新的、还没发出去的 MP4；只有上传的人、只在发出去之前能剪。要装了 ffmpeg */
    @Test
    void aVideoCanBeTrimmedCroppedAndTurnedBeforeItIsSent(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir)
        throws Exception {
        assumeTrue(ffmpegInstalled(), "ffmpeg is not installed here");
        var t = team();
        byte[] video;
        try (var in = FileFlowTests.class.getResourceAsStream("/video/portrait.mp4")) {
            video = in.readAllBytes();
        }
        var id = upload(t.admin(), t.general(), "竖着拍.mov", "video/mp4", video).path("id").asString();
        // 竖的 180×320：留上半截（180×160）、往右转一下（160×180）、翻过来，0.5 秒到 1.5 秒
        var edit = Map.of("startMs", 500, "endMs", 1500, "crop", Map.of("x", 0, "y", 0, "w", 180, "h", 160), "turn", 1, "flip", true);

        // 别人剪不了（看不到还没发出去的附件）
        assertThat(t.member().post("/api/files/" + id + "/edit", edit).status()).isEqualTo(404);
        // 时间倒着、转 5 下：不行
        assertThat(t.admin().post("/api/files/" + id + "/edit", Map.of("startMs", 1500, "endMs", 500, "turn", 0, "flip", false))
            .status()).isEqualTo(400);
        assertThat(t.admin().post("/api/files/" + id + "/edit", Map.of("startMs", 0, "endMs", 9000, "turn", 0, "flip", false))
            .status()).isEqualTo(400);

        var res = t.admin().post("/api/files/" + id + "/edit", edit);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        var edited = res.json();
        var editedId = edited.path("id").asString();
        assertThat(editedId).isNotEqualTo(id);
        assertThat(edited.path("fileName").asString()).isEqualTo("竖着拍.mp4");
        assertThat(edited.path("mimeType").asString()).isEqualTo("video/mp4");
        assertThat(edited.path("width").asInt()).isEqualTo(160);
        assertThat(edited.path("height").asInt()).isEqualTo(180);
        assertThat(edited.path("videoMs").asInt()).isBetween(900, 1100);
        assertThat(edited.path("thumbnail").asBoolean()).isTrue();
        var content = t.admin().download("/api/files/" + editedId).body();
        assertThat(codecAndSize(dir, content)).contains("Video: h264").contains("160x180");

        // 发出去以后：别人看到的是剪好的；发出去的就不能再剪了
        sendWith(t.admin(), t.general(), "", editedId);
        assertThat(t.member().download("/api/files/" + editedId).body()).isEqualTo(content);
        assertThat(t.admin().post("/api/files/" + editedId + "/edit", edit).status()).isEqualTo(404);
    }

    @Test
    void aVideoGetsAPosterWithItsSizeAndDurationWhenFfmpegIsThere() throws Exception {
        assumeTrue(ffmpegInstalled(), "ffmpeg is not installed here");
        var t = team();
        byte[] video;
        try (var in = FileFlowTests.class.getResourceAsStream("/video/portrait.mp4")) {
            video = in.readAllBytes();
        }
        var uploaded = upload(t.admin(), t.general(), "竖着拍.mp4", "video/mp4", video);
        assertThat(uploaded.path("mimeType").asString()).isEqualTo("video/mp4");
        assertThat(uploaded.path("image").asBoolean()).isFalse();
        assertThat(uploaded.path("thumbnail").asBoolean()).isTrue();
        assertThat(uploaded.path("width").asInt()).isEqualTo(180);
        assertThat(uploaded.path("height").asInt()).isEqualTo(320);
        assertThat(uploaded.path("videoMs").asInt()).isEqualTo(2000);
        // 不是语音
        assertThat(uploaded.path("durationMs").isNull()).isTrue();
        var id = uploaded.path("id").asString();
        var sent = sendWith(t.admin(), t.general(), "", id);
        var inMessage = sent.path("attachments").get(0);
        assertThat(inMessage.path("thumbnail").asBoolean()).isTrue();
        assertThat(inMessage.path("videoMs").asInt()).isEqualTo(2000);

        var poster = t.member().download("/api/files/" + id + "/thumbnail");
        assertThat(poster.statusCode()).isEqualTo(200);
        assertThat(poster.headers().firstValue("Content-Type")).hasValue("image/jpeg");
        var image = ImageIO.read(new ByteArrayInputStream(poster.body()));
        assertThat(image.getWidth()).isEqualTo(180);
        assertThat(image.getHeight()).isEqualTo(320);
    }

    private static boolean ffmpegInstalled() {
        try {
            var process = new ProcessBuilder("ffmpeg", "-version").redirectErrorStream(true).start();
            process.getInputStream().transferTo(java.io.OutputStream.nullOutputStream());
            return process.waitFor() == 0;
        } catch (Exception e) {
            return false;
        }
    }

    @Test
    void aTwentyFiveMegabyteFileUploadsInOneRequest() {
        var t = team();
        var big = new byte[25 * MB];
        big[0] = 'P';
        big[1] = 'K';
        var uploaded = upload(t.admin(), t.general(), "design.zip", "application/zip", big);
        assertThat(uploaded.path("size").asLong()).isEqualTo(25L * MB);
        assertThat(uploaded.path("image").asBoolean()).isFalse();
        assertThat(uploaded.path("mimeType").asString()).isEqualTo("application/zip");
        var id = uploaded.path("id").asString();
        sendWith(t.admin(), t.general(), "设计稿", id);
        var download = t.member().download("/api/files/" + id);
        assertThat(download.statusCode()).isEqualTo(200);
        assertThat(download.body()).hasSize(25 * MB);
        assertThat(download.headers().firstValue("Content-Disposition").orElseThrow()).startsWith("attachment");
    }

    /** 大文件分片传：一块一块按顺序传，传完变成附件；只是名字叫 .mp4 的不算视频，但也能传 */
    @Test
    void bigFilesGoUpInPartsAndBecomeAttachments() {
        var t = team();
        long size = 20L * MB + 5;
        var content = new byte[(int) size];
        System.arraycopy("\0\0\0\u0018ftypmp42".getBytes(StandardCharsets.ISO_8859_1), 0, content, 0, 12);
        content[content.length - 1] = 42;
        var start = t.admin().post("/api/uploads", Map.of("fileName", "KH总结1.0.mp4", "size", size));
        assertThat(start.status()).as(start.body()).isEqualTo(201);
        var uploadId = start.json().path("id").asString();
        assertThat(start.json().path("received").asLong()).isZero();
        var path = "/api/uploads/" + uploadId;

        assertThat(t.admin().putBytes(path + "?offset=0", slice(content, 0, 8 * MB)).json().path("received").asLong())
            .isEqualTo(8L * MB);
        // 重发同一块（以为没传上）：位置不对，查一下进度再接着传
        var again = t.admin().putBytes(path + "?offset=0", slice(content, 0, 8 * MB));
        assertThat(again.status()).isEqualTo(409);
        assertThat(again.code()).isEqualTo("upload_offset");
        assertThat(t.admin().get(path).json().path("received").asLong()).isEqualTo(8L * MB);

        // 还没传完不能用
        var early = t.admin().post("/api/conversations/" + t.general() + "/attachments?uploadId=" + uploadId, null);
        assertThat(early.status()).isEqualTo(409);
        assertThat(early.code()).isEqualTo("upload_incomplete");

        t.admin().putBytes(path + "?offset=" + 8 * MB, slice(content, 8 * MB, 16 * MB));
        var last = t.admin().putBytes(path + "?offset=" + 16 * MB, slice(content, 16 * MB, content.length));
        assertThat(last.status()).as(last.body()).isEqualTo(200);
        assertThat(last.json().path("received").asLong()).isEqualTo(size);

        // 别人看不到、拿不走
        assertThat(t.member().get(path).status()).isEqualTo(404);
        var stolen = t.member().post("/api/conversations/" + t.general() + "/attachments?uploadId=" + uploadId, null);
        assertThat(stolen.status()).isEqualTo(404);
        assertThat(stolen.code()).isEqualTo("upload_not_found");

        var done = t.admin().post("/api/conversations/" + t.general() + "/attachments?uploadId=" + uploadId, null);
        assertThat(done.status()).as(done.body()).isEqualTo(201);
        assertThat(done.json().path("fileName").asString()).isEqualTo("KH总结1.0.mp4");
        assertThat(done.json().path("mimeType").asString()).isEqualTo("video/mp4");
        assertThat(done.json().path("size").asLong()).isEqualTo(size);
        // 拿走以后就没了
        assertThat(t.admin().get(path).status()).isEqualTo(404);

        sendWith(t.admin(), t.general(), "视频", done.json().path("id").asString());
        var download = t.member().download("/api/files/" + done.json().path("id").asString());
        assertThat(download.statusCode()).isEqualTo(200);
        assertThat(download.body()).isEqualTo(content);
    }

    @Test
    void partsUploadsCheckTheSizeAndCanBeCancelled() {
        var t = team();
        var tooBig = t.admin().post("/api/uploads", Map.of("fileName", "huge.bin", "size", 2L * 1024 * MB + 1));
        assertThat(tooBig.status()).isEqualTo(413);
        assertThat(tooBig.code()).isEqualTo("file_too_large");
        assertThat(t.admin().post("/api/uploads", Map.of("fileName", "empty", "size", 0)).code()).isEqualTo("file_empty");
        assertThat(t.admin().post("/api/uploads", Map.of("fileName", "max.bin", "size", 2L * 1024 * MB)).status())
            .isEqualTo(201);

        var id = t.admin().post("/api/uploads", Map.of("fileName", "a.txt", "size", 10)).json().path("id").asString();
        // 比开始时说的多
        assertThat(t.admin().putBytes("/api/uploads/" + id + "?offset=0", new byte[11]).code())
            .isEqualTo("chunk_too_large");
        assertThat(t.member().delete("/api/uploads/" + id).status()).isEqualTo(404);
        assertThat(t.admin().delete("/api/uploads/" + id).status()).isEqualTo(204);
        assertThat(t.admin().get("/api/uploads/" + id).status()).isEqualTo(404);
    }

    private static byte[] slice(byte[] content, int from, int to) {
        return java.util.Arrays.copyOfRange(content, from, to);
    }

    @Test
    void severalAttachmentsDownloadAsOneZip() throws Exception {
        var t = team();
        var conversation = dm(t);
        var a = upload(t.admin(), conversation, "photo.png", "image/png", png(20, 10)).path("id").asString();
        var b = upload(t.admin(), conversation, "photo.png", "image/png", png(30, 10)).path("id").asString();
        var c = upload(t.admin(), conversation, "notes.txt", "text/plain", "hi".getBytes(StandardCharsets.UTF_8))
            .path("id").asString();
        sendWith(t.admin(), conversation, "三个文件", a, b, c);

        var zip = t.member().download("/api/files/zip?ids=" + a + "&ids=" + b + "&ids=" + c);
        assertThat(zip.statusCode()).isEqualTo(200);
        assertThat(zip.headers().firstValue("Content-Type").orElse("")).isEqualTo("application/zip");
        var entries = new java.util.ArrayList<String>();
        try (var in = new java.util.zip.ZipInputStream(new ByteArrayInputStream(zip.body()))) {
            for (var e = in.getNextEntry(); e != null; e = in.getNextEntry()) {
                entries.add(e.getName());
            }
        }
        // 同名的加「 (1)」
        assertThat(entries).containsExactly("photo.png", "photo (1).png", "notes.txt");

        // 有一个看不到就整个不给：私聊外的人 404
        assertThat(t.outsider().download("/api/files/zip?ids=" + a).statusCode()).isEqualTo(404);
        assertThat(t.member().download("/api/files/zip?ids=" + UUID.randomUUID()).statusCode()).isEqualTo(404);
        assertThat(client().download("/api/files/zip?ids=" + a).statusCode()).isEqualTo(401);
    }

    @Test
    void peopleOutsideTheConversationGet404() throws Exception {
        var t = team();
        var conversation = dm(t);
        var id = upload(t.admin(), conversation, "secret.png", "image/png", png(10, 10)).path("id").asString();
        sendWith(t.admin(), conversation, "只给你看", id);

        assertThat(t.member().download("/api/files/" + id).statusCode()).isEqualTo(200);
        var outsider = t.outsider().download("/api/files/" + id);
        assertThat(outsider.statusCode()).isEqualTo(404);
        assertThat(t.outsider().download("/api/files/" + id + "/thumbnail").statusCode()).isEqualTo(404);
        // 别人也不能往自己不在的会话里传文件
        var upload = t.outsider().upload("/api/conversations/" + conversation + "/attachments", "x.txt", "text/plain",
            "hi".getBytes(StandardCharsets.UTF_8));
        assertThat(upload.status()).isEqualTo(404);
        // 没登录
        assertThat(client().download("/api/files/" + id).statusCode()).isEqualTo(401);
    }

    @Test
    void anUnsentAttachmentIsOnlyVisibleToTheUploaderAndCannotBeBorrowed() {
        var t = team();
        var id = upload(t.admin(), t.general(), "draft.txt", "text/plain", "草稿".getBytes(StandardCharsets.UTF_8))
            .path("id").asString();
        assertThat(t.admin().download("/api/files/" + id).statusCode()).isEqualTo(200);
        assertThat(t.member().download("/api/files/" + id).statusCode()).isEqualTo(404);

        // 别人拿到 id 也不能挂到自己的消息上
        var borrowed = t.member().post("/api/conversations/" + t.general() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "看这个", "attachmentIds", List.of(id)));
        assertThat(borrowed.status()).isEqualTo(400);
        assertThat(borrowed.code()).isEqualTo("invalid_attachment");

        // 一个附件只能发一次
        sendWith(t.admin(), t.general(), "", id);
        var again = t.admin().post("/api/conversations/" + t.general() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "再发一次", "attachmentIds", List.of(id)));
        assertThat(again.code()).isEqualTo("invalid_attachment");
    }

    @Test
    void aMessageNeedsTextOrAnAttachment() {
        var t = team();
        var res = t.admin().post("/api/conversations/" + t.general() + "/messages", Map.of(
            "clientMsgId", UUID.randomUUID().toString(), "body", "  "));
        assertThat(res.status()).isEqualTo(400);
        assertThat(res.code()).isEqualTo("validation_failed");
        var empty = t.admin().upload("/api/conversations/" + t.general() + "/attachments", "empty.txt", "text/plain",
            new byte[0]);
        assertThat(empty.status()).isEqualTo(400);
        assertThat(empty.code()).isEqualTo("file_empty");
    }

    @Test
    void recallingAMessageDeletesItsFiles() throws Exception {
        var t = team();
        var id = upload(t.admin(), t.general(), "oops.png", "image/png", png(20, 20)).path("id").asString();
        var message = sendWith(t.admin(), t.general(), "发错了", id);
        assertThat(t.member().download("/api/files/" + id).statusCode()).isEqualTo(200);

        assertThat(t.admin().delete("/api/messages/" + message.path("id").asString()).status()).isIn(200, 204);
        assertThat(t.member().download("/api/files/" + id).statusCode()).isEqualTo(404);
        assertThat(t.admin().download("/api/files/" + id).statusCode()).isEqualTo(404);
    }

    @Test
    void aWebPageRenamedToPngIsNotServedAsAnImage() {
        var t = team();
        var html = "<html><script>alert(1)</script></html>".getBytes(StandardCharsets.UTF_8);
        var uploaded = upload(t.admin(), t.general(), "cat.png", "image/png", html);
        assertThat(uploaded.path("image").asBoolean()).isFalse();
        var id = uploaded.path("id").asString();
        sendWith(t.admin(), t.general(), "", id);
        var download = t.member().download("/api/files/" + id);
        assertThat(download.headers().firstValue("Content-Type")).hasValue("application/octet-stream");
        assertThat(download.headers().firstValue("Content-Disposition").orElseThrow()).startsWith("attachment");
    }

    @Test
    void fileNamesLoseTheirPaths() {
        var t = team();
        var uploaded = upload(t.admin(), t.general(), "..\\..\\windows\\evil.txt", "text/plain",
            "x".getBytes(StandardCharsets.UTF_8));
        assertThat(uploaded.path("fileName").asString()).isEqualTo("evil.txt");
    }

    @Test
    void conversationFilesListsSharedFilesNewestFirstForMembersOnly() throws Exception {
        var t = team();
        var dm = dm(t);
        var first = upload(t.admin(), dm, "plan.pdf", "application/pdf", "%PDF-1.4 x".getBytes(StandardCharsets.UTF_8));
        sendWith(t.admin(), dm, "", first.path("id").asString());
        var second = upload(t.member(), dm, "photo.png", "image/png", png(40, 30));
        var withPhoto = sendWith(t.member(), dm, "看图", second.path("id").asString());
        // 上传了还没发的不算
        upload(t.admin(), dm, "draft.txt", "text/plain", "x".getBytes(StandardCharsets.UTF_8));

        var page = t.admin().get("/api/conversations/" + dm + "/files").json();
        assertThat(page.path("hasMore").asBoolean()).isFalse();
        assertThat(page.path("total").asLong()).isEqualTo(2);
        var files = page.path("files");
        assertThat(files.size()).isEqualTo(2);
        assertThat(files.get(0).path("fileName").asString()).isEqualTo("photo.png");
        assertThat(files.get(0).path("image").asBoolean()).isTrue();
        assertThat(files.get(0).path("senderId").asString()).isEqualTo(t.memberId());
        assertThat(files.get(0).path("messageId").asString()).isEqualTo(withPhoto.path("id").asString());
        assertThat(files.get(1).path("fileName").asString()).isEqualTo("plan.pdf");

        // 一页一个：第二页接着往前
        var one = t.admin().get("/api/conversations/" + dm + "/files?limit=1").json();
        assertThat(one.path("hasMore").asBoolean()).isTrue();
        var before = one.path("files").get(0).path("seq").asLong();
        var next = t.admin().get("/api/conversations/" + dm + "/files?limit=1&before=" + before).json();
        assertThat(next.path("files").get(0).path("fileName").asString()).isEqualTo("plan.pdf");
        assertThat(next.path("total").isNull()).isTrue();

        // 分类：媒体（图片和视频）、文件（别的）
        var media = t.admin().get("/api/conversations/" + dm + "/files?kind=media").json();
        assertThat(media.path("total").asLong()).isEqualTo(1);
        assertThat(media.path("files").get(0).path("fileName").asString()).isEqualTo("photo.png");
        var docs = t.admin().get("/api/conversations/" + dm + "/files?kind=files").json();
        assertThat(docs.path("total").asLong()).isEqualTo(1);
        assertThat(docs.path("files").get(0).path("fileName").asString()).isEqualTo("plan.pdf");
        assertThat(t.admin().get("/api/conversations/" + dm + "/files?kind=nope").status()).isEqualTo(400);

        // 不在私聊里：当它不存在
        assertThat(t.outsider().get("/api/conversations/" + dm + "/files").status()).isEqualTo(404);
    }

    @Test
    void conversationFilesCanBeFilteredSortedAndCountedByDay() throws Exception {
        var t = team();
        var dm = dm(t);
        var url = "/api/conversations/" + dm + "/files?kind=media";
        // 管理员一条消息三张，成员一条一张
        var ids = new java.util.ArrayList<String>();
        for (var name : List.of("a.png", "b.png", "c.png")) {
            ids.add(upload(t.admin(), dm, name, "image/png", png(40, 30)).path("id").asString());
        }
        var album = sendWith(t.admin(), dm, "", ids.toArray(String[]::new));
        sendWith(t.member(), dm, "", upload(t.member(), dm, "d.png", "image/png", png(40, 30)).path("id").asString());

        // 一条消息的几张不会被分页切开：下一页从这条消息之后接着翻，切开了剩下的就看不到了
        var first = t.admin().get(url + "&limit=2").json();
        assertThat(names(first)).containsExactly("d.png", "a.png", "b.png", "c.png");
        assertThat(first.path("hasMore").asBoolean()).isFalse();

        // 旧的在前，after 往后翻
        var oldest = t.admin().get(url + "&order=oldest&limit=1").json();
        assertThat(names(oldest)).containsExactly("a.png", "b.png", "c.png");
        assertThat(oldest.path("hasMore").asBoolean()).isTrue();
        var rest = t.admin().get(url + "&order=oldest&limit=1&after=" + album.path("seq").asLong()).json();
        assertThat(names(rest)).containsExactly("d.png");
        assertThat(rest.path("hasMore").asBoolean()).isFalse();
        assertThat(rest.path("total").isNull()).isTrue();

        // 按文件名找：不分大小写，% 就是 %，不是「什么都行」；总数也只算找到的
        var found = t.admin().get(url + "&timeZone=UTC&q=D.PN").json();
        assertThat(names(found)).containsExactly("d.png");
        assertThat(found.path("total").asLong()).isEqualTo(1);
        assertThat(found.path("days").get(0).path("count").asLong()).isEqualTo(1);
        assertThat(names(t.admin().get(url + "&q=_.png").json())).isEmpty();

        // 只看成员发的：每天几个跟着筛选，谁发过不跟着（换个人筛还要选得到）
        var mine = t.admin().get(url + "&timeZone=Asia/Kuala_Lumpur&sender=" + t.memberId()).json();
        assertThat(names(mine)).containsExactly("d.png");
        assertThat(mine.path("total").asLong()).isEqualTo(1);
        assertThat(mine.path("days").size()).isEqualTo(1);
        assertThat(mine.path("days").get(0).path("count").asLong()).isEqualTo(1);
        assertThat(mine.path("senders").size()).isEqualTo(2);
        assertThat(mine.path("senders").get(1).asString()).isEqualTo(t.memberId());

        // 同一张图在不同时区算不同的一天
        for (var zone : List.of("Pacific/Kiritimati", "Pacific/Pago_Pago")) {
            var page = t.admin().get(url + "&timeZone=" + zone).json();
            var day = java.time.Instant.parse(page.path("files").get(0).path("createdAt").asString())
                .atZone(java.time.ZoneId.of(zone)).toLocalDate().toString();
            assertThat(page.path("days").get(0).path("date").asString()).isEqualTo(day);
        }

        assertThat(t.admin().get(url + "&order=nope").status()).isEqualTo(400);
        assertThat(t.admin().get(url + "&timeZone=Mars/Base").status()).isEqualTo(200);
        assertThat(t.admin().get(url).json().path("days").isNull()).isTrue();
    }

    private static List<String> names(JsonNode page) {
        var names = new java.util.ArrayList<String>();
        page.path("files").forEach(f -> names.add(f.path("fileName").asString()));
        return names;
    }

    @Test
    void linksListsEveryWebAddressSentInTheConversationNewestFirst() {
        var t = team();
        var dm = dm(t);
        var older = sendWith(t.admin(), dm, "看这个 https://example.com/a?x=1。还有 http://example.org/b) 和 https://example.com/a?x=1");
        sendWith(t.member(), dm, "没有链接的一句");
        var newer = sendWith(t.member(), dm, "文档在 https://docs.example.com/wiki/Foo_(bar), 看完说");
        var gone = sendWith(t.admin(), dm, "https://deleted.example.com");
        assertThat(t.admin().delete("/api/messages/" + gone.path("id").asString()).status()).isIn(200, 204);

        var page = t.admin().get("/api/conversations/" + dm + "/links").json();
        assertThat(page.path("hasMore").asBoolean()).isFalse();
        var links = page.path("links");
        assertThat(links.size()).isEqualTo(3);
        assertThat(links.get(0).path("url").asString()).isEqualTo("https://docs.example.com/wiki/Foo_(bar)");
        assertThat(links.get(0).path("messageId").asString()).isEqualTo(newer.path("id").asString());
        assertThat(links.get(0).path("senderId").asString()).isEqualTo(t.memberId());
        assertThat(links.get(0).path("excerpt").asString()).startsWith("文档在");
        // 同一条消息里重复的只留一个，句号和右括号不算网址
        assertThat(links.get(1).path("url").asString()).isEqualTo("https://example.com/a?x=1");
        assertThat(links.get(2).path("url").asString()).isEqualTo("http://example.org/b");
        assertThat(links.get(2).path("seq").asLong()).isEqualTo(older.path("seq").asLong());

        // 按消息翻页：一条消息的几个网址在同一页
        var one = t.admin().get("/api/conversations/" + dm + "/links?limit=1").json();
        assertThat(one.path("hasMore").asBoolean()).isTrue();
        assertThat(one.path("links").size()).isEqualTo(1);
        var next = t.admin().get("/api/conversations/" + dm + "/links?limit=1&before="
            + one.path("links").get(0).path("seq").asLong()).json();
        assertThat(next.path("links").size()).isEqualTo(2);

        assertThat(one.path("nextSeq").asLong()).isEqualTo(newer.path("seq").asLong());

        // 旧的在前、只看一个人的；每天几个跟着筛选，谁发过不跟着
        var oldest = t.admin().get("/api/conversations/" + dm + "/links?order=oldest&limit=1&timeZone=Asia/Kuala_Lumpur").json();
        assertThat(oldest.path("links").get(0).path("url").asString()).isEqualTo("https://example.com/a?x=1");
        assertThat(oldest.path("total").asLong()).isEqualTo(3);
        assertThat(oldest.path("days").get(0).path("count").asLong()).isEqualTo(3);
        var rest = t.admin().get("/api/conversations/" + dm + "/links?order=oldest&after="
            + oldest.path("nextSeq").asLong()).json();
        assertThat(rest.path("links").size()).isEqualTo(1);
        assertThat(rest.path("nextSeq").isNull()).isTrue();
        var mine = t.admin().get("/api/conversations/" + dm + "/links?timeZone=UTC&sender=" + t.memberId()).json();
        assertThat(mine.path("links").size()).isEqualTo(1);
        assertThat(mine.path("total").asLong()).isEqualTo(1);
        assertThat(mine.path("senders").size()).isEqualTo(2);
        assertThat(t.admin().get("/api/conversations/" + dm + "/links?order=nope").status()).isEqualTo(400);

        assertThat(t.outsider().get("/api/conversations/" + dm + "/links").status()).isEqualTo(404);
    }
}
