package app.chat.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import app.chat.support.ApiClient;
import app.chat.support.IntegrationTest;
import com.sun.net.httpserver.HttpServer;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** 发链接时气泡里的卡片：服务器抓网页、按网址缓存、发的人可以不要、编辑换网址 */
class LinkPreviewTests extends IntegrationTest {

    private HttpServer site;
    private String base;
    private final AtomicInteger hits = new AtomicInteger();

    @BeforeEach
    void startSite() throws Exception {
        site = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        var cover = png();
        site.createContext("/cover.png", ex -> {
            ex.getResponseHeaders().add("Content-Type", "image/png");
            ex.sendResponseHeaders(200, cover.length);
            ex.getResponseBody().write(cover);
            ex.close();
        });
        site.createContext("/", ex -> {
            hits.incrementAndGet();
            var path = ex.getRequestURI().getPath();
            var html = path.endsWith("/none") ? "<html><body>什么都没有</body></html>"
                : "<head><meta property=\"og:title\" content=\"标题 " + path + "\">"
                + "<meta property=\"og:description\" content=\"一句简介\">"
                + "<meta property=\"og:site_name\" content=\"测试网站\">"
                + "<meta property=\"og:image\" content=\"/cover.png\"></head>";
            var body = html.getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("Content-Type", "text/html; charset=utf-8");
            ex.sendResponseHeaders(200, body.length);
            ex.getResponseBody().write(body);
            ex.close();
        });
        site.start();
        // 每个测试用不同的路径，缓存互不影响
        base = "http://127.0.0.1:" + site.getAddress().getPort() + "/" + UUID.randomUUID();
    }

    @AfterEach
    void stopSite() {
        site.stop(0);
    }

    private static byte[] png() throws Exception {
        var image = new BufferedImage(1200, 630, BufferedImage.TYPE_INT_RGB);
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    private static JsonNode send(ApiClient client, String conversation, String text, Boolean linkPreview) {
        var body = new HashMap<String, Object>(Map.of("clientMsgId", UUID.randomUUID().toString(), "body", text));
        if (linkPreview != null) {
            body.put("linkPreview", linkPreview);
        }
        var res = client.post("/api/conversations/" + conversation + "/messages", body);
        assertThat(res.status()).as(res.body()).isEqualTo(201);
        return res.json();
    }

    private static JsonNode message(ApiClient client, String conversation, String id) {
        for (var m : client.get("/api/conversations/" + conversation + "/messages").json().path("messages")) {
            if (m.path("id").asString().equals(id)) {
                return m;
            }
        }
        throw new AssertionError("没有这条消息");
    }

    /** 后台抓完会补上卡片（占一个号、推给大家）：等一会儿 */
    private static JsonNode awaitCard(ApiClient client, String conversation, String id) throws InterruptedException {
        for (int i = 0; i < 100; i++) {
            var m = message(client, conversation, id);
            if (!m.path("linkPreview").isNull() && m.path("updatedSeq").asLong() > m.path("seq").asLong()) {
                return m;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("卡片一直没出来");
    }

    private String chat(ApiClient a, ApiClient b) {
        return a.post("/api/chats", Map.of("userIds", List.of(idOf(b)))).json().path("id").asString();
    }

    @Test
    void cardArrivesAfterSendingAndIsCachedForTheNextOne() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = chat(a, b);
        var url = base + "/post";

        var first = send(a, dm, "看看这个 " + url + " ，周五要用", null);
        var withCard = awaitCard(b, dm, first.path("id").asString());
        var card = withCard.path("linkPreview");
        assertThat(card.path("url").asString()).isEqualTo(url);
        assertThat(card.path("title").asString()).endsWith("/post");
        assertThat(card.path("description").asString()).isEqualTo("一句简介");
        assertThat(card.path("siteName").asString()).isEqualTo("测试网站");
        assertThat(card.path("image").path("width").asInt()).isEqualTo(720);
        assertThat(card.path("image").path("height").asInt()).isEqualTo(378);
        // 补上卡片占了一个号，断线补拉也拿得到
        assertThat(withCard.path("updatedSeq").asLong()).isGreaterThan(first.path("seq").asLong());

        var image = b.download(card.path("image").path("url").asString());
        assertThat(image.statusCode()).isEqualTo(200);
        assertThat(image.headers().firstValue("Content-Type")).hasValue("image/jpeg");

        // 同一个网址再发：缓存里有，发出去就带卡片，不再去抓
        int before = hits.get();
        var second = send(b, dm, url, null);
        assertThat(second.path("linkPreview").path("title").asString()).endsWith("/post");
        assertThat(hits.get()).isEqualTo(before);
    }

    @Test
    void composerLookupAndSkippingTheCard() {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = chat(a, b);
        var url = base + "/look";

        var res = a.get("/api/link-previews?url=" + URLEncoder.encode(url, StandardCharsets.UTF_8));
        assertThat(res.status()).as(res.body()).isEqualTo(200);
        assertThat(res.json().path("title").asString()).endsWith("/look");

        // 拿不到预览的网页：204
        var none = a.get("/api/link-previews?url=" + URLEncoder.encode(base + "/none", StandardCharsets.UTF_8));
        assertThat(none.status()).isEqualTo(204);
        // 不是网址：400
        assertThat(a.get("/api/link-previews?url=" + URLEncoder.encode("就是一句话", StandardCharsets.UTF_8)).status())
            .isEqualTo(400);

        // 点了 ×：这条不带卡片
        var plain = send(a, dm, url, false);
        assertThat(plain.path("linkPreview").isNull()).isTrue();
        // 带了：马上有卡片（输入框里已经抓过了）
        var card = send(a, dm, url, true);
        assertThat(card.path("linkPreview").path("url").asString()).isEqualTo(url);
        // 「链接」分页也有标题；没抓到过的是 null
        send(a, dm, base + "/none", true);
        var links = b.get("/api/conversations/" + dm + "/links").json().path("links");
        assertThat(links.get(0).path("title").isNull()).isTrue();
        assertThat(links.get(1).path("title").asString()).endsWith("/look");

        // 编辑点了 × 的那条也不会加回来
        var edited = a.patch("/api/messages/" + plain.path("id").asString(), Map.of("body", url + " 改了"));
        assertThat(edited.json().path("linkPreview").isNull()).isTrue();
    }

    @Test
    void editingChangesOrDropsTheCardAndRecallRemovesIt() throws Exception {
        var a = employee("Alice");
        var b = employee("Bob");
        var dm = chat(a, b);
        var first = base + "/one";
        var second = base + "/two";
        // 先让两个网址都进缓存
        a.get("/api/link-previews?url=" + URLEncoder.encode(first, StandardCharsets.UTF_8));
        a.get("/api/link-previews?url=" + URLEncoder.encode(second, StandardCharsets.UTF_8));

        var sent = send(a, dm, "拿不到的 " + base + "/none 和 " + first, null);
        var id = sent.path("id").asString();
        // 第一个网址抓过但拿不到：用第二个
        assertThat(sent.path("linkPreview").path("url").asString()).isEqualTo(first);

        // 原来的网址还在：卡片不变
        var kept = a.patch("/api/messages/" + id, Map.of("body", "补一句 " + first)).json();
        assertThat(kept.path("linkPreview").path("url").asString()).isEqualTo(first);
        // 换了网址：换卡片
        var changed = a.patch("/api/messages/" + id, Map.of("body", "换成 " + second)).json();
        assertThat(changed.path("linkPreview").path("url").asString()).isEqualTo(second);
        // 删掉网址：没有卡片
        var gone = a.patch("/api/messages/" + id, Map.of("body", "不要链接了")).json();
        assertThat(gone.path("linkPreview").isNull()).isTrue();

        var again = send(a, dm, first, null);
        assertThat(a.delete("/api/messages/" + again.path("id").asString()).json().path("linkPreview").isNull())
            .isTrue();
    }
}
