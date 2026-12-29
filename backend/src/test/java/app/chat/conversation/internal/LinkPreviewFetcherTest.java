package app.chat.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** 链接卡片：读网页里的 og 信息、只抓公网地址 */
class LinkPreviewFetcherTest {

    private HttpServer server;
    private String base;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private void page(String path, String contentType, byte[] body) {
        server.createContext(path, ex -> {
            ex.getResponseHeaders().add("Content-Type", contentType);
            ex.sendResponseHeaders(200, body.length);
            ex.getResponseBody().write(body);
            ex.close();
        });
    }

    private void redirect(String path, String to) {
        server.createContext(path, ex -> {
            ex.getResponseHeaders().add("Location", to);
            ex.sendResponseHeaders(302, -1);
            ex.close();
        });
    }

    static byte[] png(int w, int h) throws Exception {
        var image = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(java.awt.Color.ORANGE);
        g.fillRect(0, 0, w, h);
        g.dispose();
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    @Test
    void readsOpenGraphTags() {
        var page = LinkPreviewFetcher.parse("""
            <html><head><title>别用这个</title>
            <meta property="og:title" content="季度 &amp; 业绩 &#x1F600;">
            <meta content='一句简介' property='og:description'>
            <meta name="description" content="后备的简介">
            <meta property="og:site_name" content="Kunzz">
            <meta property="og:image" content="/img/cover.png">
            </head><body><meta property="og:title" content="正文里的不算"></body></html>
            """, "example.com");
        assertThat(page.title()).isEqualTo("季度 & 业绩 😀");
        assertThat(page.description()).isEqualTo("一句简介");
        assertThat(page.siteName()).isEqualTo("Kunzz");
        assertThat(page.imageUrl()).isEqualTo("/img/cover.png");
    }

    @Test
    void fallsBackToTitleAndDescription() {
        var page = LinkPreviewFetcher.parse("""
            <head><TITLE>
              公共假期   一览
            </TITLE><meta name="description" content="全国及各州"></head>
            """, "gov.my");
        assertThat(page.title()).isEqualTo("公共假期 一览");
        assertThat(page.description()).isEqualTo("全国及各州");
        assertThat(page.siteName()).isNull();
        assertThat(page.imageUrl()).isNull();

        // 很长的截断
        var longOne = LinkPreviewFetcher.parse("<title>" + "字".repeat(500) + "</title>", "x");
        assertThat(longOne.title().codePointCount(0, longOne.title().length())).isEqualTo(LinkPreviewFetcher.TITLE_MAX);
        assertThat(longOne.title()).endsWith("…");
    }

    @Test
    void decodesTheCharsetThePageNames() {
        var gbk = Charset.forName("GBK");
        var html = "<head><meta charset=\"gbk\"><title>中文标题</title></head>".getBytes(gbk);
        assertThat(LinkPreviewFetcher.parse(LinkPreviewFetcher.decode(html, "text/html"), "x").title())
            .isEqualTo("中文标题");
        var header = "<title>中文标题</title>".getBytes(gbk);
        assertThat(LinkPreviewFetcher.parse(LinkPreviewFetcher.decode(header, "text/html; charset=GBK"), "x").title())
            .isEqualTo("中文标题");
    }

    @Test
    void onlyPublicAddressesCount() throws Exception {
        for (var address : new String[] {"127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.50.17", "169.254.169.254",
            "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1",
            "::ffff:192.168.1.1", "64:ff9b::a00:1"}) {
            assertThat(LinkPreviewFetcher.isPublic(InetAddress.getByName(address))).as(address).isFalse();
        }
        for (var address : new String[] {"8.8.8.8", "1.1.1.1", "203.0.114.5", "2606:4700:4700::1111",
            "::ffff:8.8.8.8"}) {
            assertThat(LinkPreviewFetcher.isPublic(InetAddress.getByName(address))).as(address).isTrue();
        }
    }

    @Test
    void doesNotFetchLocalAddresses() {
        page("/a", "text/html", "<title>内网的东西</title>".getBytes(StandardCharsets.UTF_8));
        assertThat(new LinkPreviewFetcher(false).fetch(base + "/a")).isNull();
        assertThat(new LinkPreviewFetcher(false).fetch("http://localhost:" + server.getAddress().getPort() + "/a"))
            .isNull();
        assertThat(new LinkPreviewFetcher(false).fetch("file:///etc/passwd")).isNull();
    }

    @Test
    void followsRedirectsAndShrinksTheImage() throws Exception {
        page("/cover.png", "image/png", png(1600, 900));
        page("/post", "text/html; charset=utf-8", """
            <head><meta property="og:title" content="发布会回放"><meta property="og:image" content="/cover.png"></head>
            """.getBytes(StandardCharsets.UTF_8));
        redirect("/short", base + "/post");

        var fetched = new LinkPreviewFetcher(true).fetch(base + "/short");
        assertThat(fetched).isNotNull();
        assertThat(fetched.title()).isEqualTo("发布会回放");
        assertThat(fetched.description()).isNull();
        assertThat(fetched.image()).isNotNull();
        assertThat(fetched.image().width()).isEqualTo(LinkPreviewFetcher.IMAGE_SIDE);
        assertThat(fetched.image().height()).isEqualTo(405);
        assertThat(fetched.image().type()).isEqualTo("image/jpeg");
    }

    @Test
    void readsTagsFarDownABigHeadAndStopsAtItsEnd() {
        // YouTube 这种：head 里先是八九百 KB 的脚本，og:title 在后面；head 后面的正文很大，不用读
        var head = "<head><script>" + "x".repeat(900_000) + "</script>"
            + "<meta property=\"og:title\" content=\"很靠后的标题\"></HEAD>";
        var body = "<body><meta property=\"og:description\" content=\"正文里的不算\">" + "y".repeat(3_000_000) + "</body>";
        page("/big", "text/html; charset=utf-8", (head + body).getBytes(StandardCharsets.UTF_8));

        var fetched = new LinkPreviewFetcher(true).fetch(base + "/big");
        assertThat(fetched).isNotNull();
        assertThat(fetched.title()).isEqualTo("很靠后的标题");
        assertThat(fetched.description()).isNull();
    }

    @Test
    void skipsPagesWithoutATitleAndImagesThatAreNotImages() {
        page("/empty", "text/html", "<html><body>没有标题</body></html>".getBytes(StandardCharsets.UTF_8));
        page("/pdf", "application/pdf", "%PDF-1.4".getBytes(StandardCharsets.UTF_8));
        page("/fake.png", "image/png", "<script>".getBytes(StandardCharsets.UTF_8));
        page("/p", "text/html", "<meta property=\"og:title\" content=\"有图吗\"><meta property=\"og:image\" content=\"fake.png\">"
            .getBytes(StandardCharsets.UTF_8));

        var fetcher = new LinkPreviewFetcher(true);
        assertThat(fetcher.fetch(base + "/empty")).isNull();
        assertThat(fetcher.fetch(base + "/pdf")).isNull();
        assertThat(fetcher.fetch(base + "/missing")).isNull();
        var noImage = fetcher.fetch(base + "/p");
        assertThat(noImage.title()).isEqualTo("有图吗");
        assertThat(noImage.image()).isNull();
    }

    @Test
    void googleFilesThatNeedSignInHaveACardWithoutAName() throws Exception {
        var google = new LinkPreviewFetcher(true) {
            @Override
            boolean isGoogleFile(java.net.URI uri) {
                return true;
            }
        };
        page("/open", "text/html; charset=utf-8", ("<head><meta property=\"og:title\" content=\"第一季销售\">"
            + "<title>第一季销售 - Google Sheets</title></head>").getBytes(StandardCharsets.UTF_8));
        page("/login", "text/html", "<head><title>Google Sheets: Sign-in</title></head>".getBytes(StandardCharsets.UTF_8));
        redirect("/private", "https://accounts.google.com/ServiceLogin?continue=x");
        for (int status : new int[] {401, 403, 404}) {
            server.createContext("/" + status, ex -> {
                ex.sendResponseHeaders(status, -1);
                ex.close();
            });
        }

        assertThat(google.fetch(base + "/open").title()).isEqualTo("第一季销售");
        for (var path : new String[] {"/login", "/private", "/401", "/403"}) {
            assertThat(google.fetch(base + path)).as(path).isSameAs(LinkPreviewFetcher.LOCKED);
        }
        // 删掉了、网址不对：没有卡片
        assertThat(google.fetch(base + "/404")).isNull();
        // 别的网站要登录：照旧没有卡片
        assertThat(new LinkPreviewFetcher(true).fetch(base + "/private")).isNull();
        assertThat(new LinkPreviewFetcher(true).fetch(base + "/403")).isNull();
    }

    @Test
    void knowsGoogleFileAddresses() {
        for (var url : new String[] {"https://docs.google.com/spreadsheets/d/1Bx/edit?gid=0#gid=0",
            "https://docs.google.com/document/u/1/d/1Qe/edit", "https://docs.google.com/a/kunzz.test/presentation/d/1Zk"}) {
            assertThat(GoogleFiles.isFile(java.net.URI.create(url))).as(url).isTrue();
        }
        for (var url : new String[] {"https://docs.google.com/spreadsheets/u/0/", "https://docs.google.com/forms/d/e/1/viewform",
            "https://docs.google.com.evil.test/document/d/1/edit", "https://example.com/document/d/1/edit"}) {
            assertThat(GoogleFiles.isFile(java.net.URI.create(url))).as(url).isFalse();
        }
    }
}
