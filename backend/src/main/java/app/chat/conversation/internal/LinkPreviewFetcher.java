package app.chat.conversation.internal;

import app.chat.shared.image.Images;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 打开一个网页，读出做链接卡片用的东西：标题、简介、网站名和一张图（og:title、og:description、og:site_name、og:image，
 * 没有就退到 twitter:* 和 &lt;title&gt;、description）。图缩小到最长边 {@link #IMAGE_SIDE}、去掉元数据。
 *
 * <p>防止有人借它探我们自己的网络（SSRF）：只抓 http / https，每一跳（包括跳转和图片）都先查域名解析出来的地址，
 * 内网、本机、云服务器内部地址一律不抓；网页最多读 {@link #MAX_HTML} 字节，图片最多 {@link #MAX_IMAGE}，每次请求有超时。
 * 不把网址写进日志（网址是消息内容，ADR-0011）。
 */
@Component
class LinkPreviewFetcher {

    private static final Logger log = LoggerFactory.getLogger(LinkPreviewFetcher.class);

    record Image(byte[] bytes, String type, int width, int height) {
    }

    record Fetched(String title, String description, String siteName, Image image) {
    }

    /** Google 文件没开放：知道是什么，看不到名字 */
    static final Fetched LOCKED = new Fetched(null, null, null, null);

    record Page(String title, String description, String siteName, String imageUrl) {
    }

    static final int MAX_HTML = 2 * 1024 * 1024;
    static final int MAX_IMAGE = 5 * 1024 * 1024;
    static final int IMAGE_SIDE = 720;
    static final int MAX_REDIRECTS = 5;
    static final int TITLE_MAX = 200;
    static final int DESCRIPTION_MAX = 300;
    static final int SITE_MAX = 80;
    private static final Duration TIMEOUT = Duration.ofSeconds(6);
    /** 网站看到的是这个名字（不是浏览器），有的网站只给认识的预览程序 og 信息 */
    private static final String USER_AGENT = "Mozilla/5.0 (compatible; ChatLinkPreview/1.0)";

    private final HttpClient http = HttpClient.newBuilder()
        .followRedirects(HttpClient.Redirect.NEVER)
        .connectTimeout(Duration.ofSeconds(4))
        .build();
    /** 只给测试用：测试里的假网站在本机 */
    private final boolean allowPrivate;

    LinkPreviewFetcher(@Value("${chat.link-previews.allow-private-addresses:false}") boolean allowPrivate) {
        this.allowPrivate = allowPrivate;
    }

    /**
     * 拿不到能用的标题或简介时返回 null（网站不让抓、超时、不是网页、内网地址……）。
     * 要登录才看得到的 Google 文件是 {@link #LOCKED}：有卡片，没有名字
     */
    Fetched fetch(String url) {
        try {
            var uri = URI.create(url);
            boolean google = isGoogleFile(uri);
            var page = get(uri, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", MAX_HTML);
            if (page == SIGN_IN) {
                return google ? LOCKED : null;
            }
            if (page == null || !isHtml(page.type())) {
                return null;
            }
            var html = decode(page.body(), page.type());
            // 看得到的文件一定写了 og:title；没写的是登录页，它的标题不是文件名
            if (google && !html.contains("og:title")) {
                return LOCKED;
            }
            var info = parse(html, page.uri().getHost());
            if (info.title() == null && info.description() == null) {
                return null;
            }
            Image image = null;
            if (info.imageUrl() != null) {
                image = image(page.uri(), info.imageUrl());
            }
            return new Fetched(info.title(), info.description(), info.siteName(), image);
        } catch (IllegalArgumentException | IOException e) {
            log.debug("link preview failed: {}", e.getClass().getSimpleName());
            return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
    }

    /** 测试里换成本机的假网站 */
    boolean isGoogleFile(URI uri) {
        return GoogleFiles.isFile(uri);
    }

    private Image image(URI base, String ref) throws IOException, InterruptedException {
        URI uri;
        try {
            uri = base.resolve(ref.strip().replace(" ", "%20"));
        } catch (IllegalArgumentException e) {
            return null;
        }
        var res = get(uri, "image/avif;q=0.1,image/webp;q=0.5,image/png,image/jpeg,image/gif,*/*;q=0.1", MAX_IMAGE);
        if (res == null || res == SIGN_IN) {
            return null;
        }
        var bytes = res.body();
        if (Images.sniff(bytes, bytes.length) == null) {
            return null;
        }
        var size = Images.size(new ByteArrayInputStream(bytes));
        if (size == null || Images.tooBigToDecode(size)) {
            return null;
        }
        var orientation = Images.exifOrientation(bytes, bytes.length);
        var thumb = Images.thumbnail(new ByteArrayInputStream(bytes), size, orientation, IMAGE_SIDE);
        if (thumb == null) {
            return null;
        }
        var out = Images.size(new ByteArrayInputStream(thumb.bytes()));
        if (out == null) {
            return null;
        }
        return new Image(thumb.bytes(), thumb.mimeType(), out.width(), out.height());
    }

    private record Response(URI uri, String type, byte[] body) {
    }

    /** 要登录或没有权限：跳到了 Google 的登录页，或者 401、403 */
    private static final Response SIGN_IN = new Response(null, "", new byte[0]);

    /** GET，自己跟着跳转走（每一跳都查地址）。要登录返回 SIGN_IN；别的不是 200、太大、地址不让抓都返回 null */
    private Response get(URI uri, String accept, int maxBytes) throws IOException, InterruptedException {
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (GoogleFiles.isSignIn(uri)) {
                return SIGN_IN;
            }
            if (!allowed(uri)) {
                return null;
            }
            var request = HttpRequest.newBuilder(uri).timeout(TIMEOUT)
                .header("User-Agent", USER_AGENT)
                .header("Accept", accept)
                .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
                .GET().build();
            var res = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
            int status = res.statusCode();
            if (status >= 300 && status < 400) {
                res.body().close();
                var location = res.headers().firstValue("Location").orElse(null);
                if (location == null) {
                    return null;
                }
                uri = uri.resolve(location.strip().replace(" ", "%20"));
                continue;
            }
            try (var in = res.body()) {
                if (status == 401 || status == 403) {
                    return SIGN_IN;
                }
                if (status != 200) {
                    return null;
                }
                long length = res.headers().firstValueAsLong("Content-Length").orElse(-1);
                if (length > maxBytes && maxBytes == MAX_IMAGE) {
                    return null;
                }
                var type = res.headers().firstValue("Content-Type").orElse("");
                return new Response(uri, type, readAtMost(in, maxBytes, maxBytes == MAX_IMAGE));
            }
        }
        return null;
    }

    /**
     * 图片要读完整，读不完整就不要。网页只要 head（og 信息在里面）：读到 &lt;/head&gt; 就停，
     * 最多 max 字节（YouTube 这种 head 里塞了很多脚本的，og:title 在八百多 KB 处）
     */
    private static byte[] readAtMost(InputStream in, int max, boolean whole) throws IOException {
        if (whole) {
            var bytes = in.readNBytes(max);
            if (bytes.length == max && in.read() != -1) {
                throw new IOException("too large");
            }
            return bytes;
        }
        var out = new java.io.ByteArrayOutputStream();
        var chunk = new byte[16 * 1024];
        // 上一块最后 6 个字节接在这一块前面一起找：跨块的 </head> 也认得
        var window = new byte[6 + chunk.length];
        int carry = 0;
        int n;
        while (out.size() < max && (n = in.read(chunk, 0, Math.min(chunk.length, max - out.size()))) > 0) {
            out.write(chunk, 0, n);
            System.arraycopy(chunk, 0, window, carry, n);
            int length = carry + n;
            if (endsHead(window, length)) {
                break;
            }
            carry = Math.min(6, length);
            System.arraycopy(window, length - carry, window, 0, carry);
        }
        return out.toByteArray();
    }

    private static boolean endsHead(byte[] bytes, int length) {
        outer:
        for (int i = 0; i <= length - 7; i++) {
            for (int j = 0; j < 7; j++) {
                if (Character.toLowerCase((char) bytes[i + j]) != "</head>".charAt(j)) {
                    continue outer;
                }
            }
            return true;
        }
        return false;
    }

    private boolean allowed(URI uri) {
        var scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) {
            return false;
        }
        var host = uri.getHost();
        if (host == null || host.isEmpty() || uri.getUserInfo() != null) {
            return false;
        }
        if (allowPrivate) {
            return true;
        }
        int port = uri.getPort();
        if (port != -1 && port != 80 && port != 443 && port != 8080 && port != 8443) {
            return false;
        }
        try {
            for (var address : InetAddress.getAllByName(host)) {
                if (!isPublic(address)) {
                    return false;
                }
            }
            return true;
        } catch (UnknownHostException e) {
            return false;
        }
    }

    /** 公网地址才抓：本机、内网、链路本地、组播、运营商 NAT（100.64/10）、IPv6 的内网段、内嵌 IPv4 的都不行 */
    static boolean isPublic(InetAddress address) {
        if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isLinkLocalAddress()
            || address.isSiteLocalAddress() || address.isMulticastAddress()) {
            return false;
        }
        byte[] b = address.getAddress();
        if (address instanceof Inet4Address) {
            int a0 = b[0] & 0xFF;
            int a1 = b[1] & 0xFF;
            return a0 != 0 && a0 < 224 && !(a0 == 100 && a1 >= 64 && a1 < 128) && !(a0 == 192 && a1 == 0 && (b[2] & 0xFF) == 0)
                && !(a0 == 198 && (a1 == 18 || a1 == 19));
        }
        if (address instanceof Inet6Address) {
            int first = b[0] & 0xFF;
            if ((first & 0xFE) == 0xFC) {
                return false;
            }
            // ::ffff:a.b.c.d 和 64:ff9b::a.b.c.d 里面其实是 IPv4，按 IPv4 查
            boolean mapped = true;
            for (int i = 0; i < 10; i++) {
                mapped &= b[i] == 0;
            }
            boolean nat64 = first == 0 && b[1] == 0x64 && (b[2] & 0xFF) == 0xFF && (b[3] & 0xFF) == 0x9B;
            if ((mapped && (b[10] & 0xFF) == 0xFF && (b[11] & 0xFF) == 0xFF) || nat64) {
                try {
                    return isPublic(InetAddress.getByAddress(new byte[] {b[12], b[13], b[14], b[15]}));
                } catch (UnknownHostException e) {
                    return false;
                }
            }
            // 2000::/3 以外（包括旧的 IPv4 兼容地址）都不抓
            return (first & 0xE0) == 0x20;
        }
        return false;
    }

    private static boolean isHtml(String type) {
        var t = type.toLowerCase(Locale.ROOT);
        return t.isEmpty() || t.startsWith("text/html") || t.startsWith("application/xhtml");
    }

    private static final Pattern CHARSET = Pattern.compile("charset\\s*=\\s*[\"']?([A-Za-z0-9._:-]+)",
        Pattern.CASE_INSENSITIVE);

    /** 按 Content-Type 里的编码，没有就看网页开头的 meta charset，再没有当 UTF-8 */
    static String decode(byte[] body, String contentType) {
        Charset charset = charset(contentType);
        if (charset == null) {
            var head = new String(body, 0, Math.min(body.length, 4096), StandardCharsets.ISO_8859_1);
            var m = Pattern.compile("<meta[^>]+charset\\s*=\\s*[\"']?([A-Za-z0-9._:-]+)", Pattern.CASE_INSENSITIVE)
                .matcher(head);
            charset = m.find() ? charset(" charset=" + m.group(1)) : null;
        }
        return new String(body, charset == null ? StandardCharsets.UTF_8 : charset);
    }

    private static Charset charset(String text) {
        var m = CHARSET.matcher(text == null ? "" : text);
        if (!m.find()) {
            return null;
        }
        try {
            return Charset.forName(m.group(1));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static final Pattern META = Pattern.compile("<meta\\s[^>]*>", Pattern.CASE_INSENSITIVE);
    private static final Pattern ATTR = Pattern.compile(
        "([a-zA-Z_:-]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'>]+))");
    private static final Pattern TITLE = Pattern.compile("<title[^>]*>([\\s\\S]*?)</title>", Pattern.CASE_INSENSITIVE);
    private static final Set<String> KEYS = Set.of("og:title", "og:description", "og:site_name", "og:image",
        "og:image:url", "og:image:secure_url", "twitter:title", "twitter:description", "twitter:image",
        "twitter:image:src", "description");

    /** 读 head 里的 meta 和 title。host 是最后的网址的主机名，网页没写网站名时不用它（卡片上本来就显示域名） */
    static Page parse(String html, String host) {
        int end = html.toLowerCase(Locale.ROOT).indexOf("</head>");
        var head = end >= 0 ? html.substring(0, end) : html;
        Map<String, String> meta = new HashMap<>();
        Matcher m = META.matcher(head);
        while (m.find()) {
            String key = null;
            String content = null;
            Matcher a = ATTR.matcher(m.group());
            while (a.find()) {
                var name = a.group(1).toLowerCase(Locale.ROOT);
                var value = a.group(2) != null ? a.group(2) : a.group(3) != null ? a.group(3) : a.group(4);
                if (name.equals("property") || name.equals("name")) {
                    key = value.strip().toLowerCase(Locale.ROOT);
                } else if (name.equals("content")) {
                    content = value;
                }
            }
            if (key != null && content != null && KEYS.contains(key) && !meta.containsKey(key)) {
                var text = clean(content, 2000);
                if (text != null) {
                    meta.put(key, text);
                }
            }
        }
        String title = first(meta, "og:title", "twitter:title");
        if (title == null) {
            var t = TITLE.matcher(head);
            title = t.find() ? clean(t.group(1), TITLE_MAX) : null;
        }
        var description = first(meta, "og:description", "twitter:description", "description");
        var site = first(meta, "og:site_name");
        var image = first(meta, "og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src");
        return new Page(cut(title, TITLE_MAX), cut(description, DESCRIPTION_MAX), cut(site, SITE_MAX), image);
    }

    private static String first(Map<String, String> meta, String... keys) {
        for (var key : keys) {
            if (meta.containsKey(key)) {
                return meta.get(key);
            }
        }
        return null;
    }

    private static String cut(String text, int max) {
        if (text == null || text.codePointCount(0, text.length()) <= max) {
            return text;
        }
        return text.substring(0, text.offsetByCodePoints(0, max - 1)).strip() + "…";
    }

    /** 去掉标签、解开 &amp;amp; 这类字符、空白压成一个空格；空的返回 null */
    private static String clean(String text, int max) {
        var plain = unescape(text.replaceAll("<[^>]*>", " ")).replaceAll("\\s+", " ").strip();
        return plain.isEmpty() ? null : cut(plain, max);
    }

    private static final Pattern ENTITY = Pattern.compile("&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z]{2,8});");
    private static final Map<String, String> NAMED = Map.of("amp", "&", "lt", "<", "gt", ">", "quot", "\"",
        "apos", "'", "nbsp", " ", "mdash", "—", "ndash", "–", "hellip", "…", "middot", "·");

    static String unescape(String text) {
        var m = ENTITY.matcher(text);
        var out = new StringBuilder();
        while (m.find()) {
            var e = m.group(1);
            String value;
            if (e.startsWith("#")) {
                try {
                    int cp = e.length() > 1 && (e.charAt(1) == 'x' || e.charAt(1) == 'X')
                        ? Integer.parseInt(e.substring(2), 16) : Integer.parseInt(e.substring(1));
                    value = Character.isValidCodePoint(cp) && cp != 0 ? new String(Character.toChars(cp)) : "";
                } catch (NumberFormatException ex) {
                    value = m.group();
                }
            } else {
                value = NAMED.getOrDefault(e.toLowerCase(Locale.ROOT), m.group());
            }
            m.appendReplacement(out, Matcher.quoteReplacement(value));
        }
        m.appendTail(out);
        return out.toString();
    }
}
