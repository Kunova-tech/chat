package app.chat.mobile;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/** 哪些链接算聊天室自己的。用 java.net.URI，不用 android.net.Uri：好在电脑上测 */
public final class UrlPolicy {

    private UrlPolicy() {}

    /**
     * 点了一个链接（邮件里的会话链接、设密码链接）：是聊天室网站的就返回站内地址（路径 + 查询 + #），交给网页跳；
     * 不是（别的网站、协议或端口不同、带用户名的怪链接、写错的）返回 null。
     *
     * @param appOrigin 外壳加载的网站，比如 https://chat.kunzzgroup.com
     */
    public static String pathForAppLink(String url, String appOrigin) {
        if (url == null || appOrigin == null) {
            return null;
        }
        try {
            URI link = new URI(url);
            URI site = new URI(appOrigin);
            if (link.getScheme() == null || link.getHost() == null || link.getRawUserInfo() != null) {
                return null;
            }
            boolean sameOrigin = link.getScheme().equalsIgnoreCase(site.getScheme())
                && link.getHost().toLowerCase(Locale.ROOT).equals(site.getHost().toLowerCase(Locale.ROOT))
                && port(link) == port(site);
            if (!sameOrigin) {
                return null;
            }
            String path = link.getRawPath() == null || link.getRawPath().isEmpty() ? "/" : link.getRawPath();
            String query = link.getRawQuery() == null ? "" : "?" + link.getRawQuery();
            String hash = link.getRawFragment() == null ? "" : "#" + link.getRawFragment();
            return path + query + hash;
        } catch (URISyntaxException e) {
            return null;
        }
    }

    /**
     * 冷启动时直接打开的完整地址：网站的「协议 + 主机 + 端口」接上站内地址。不是站内地址（不以 / 开头、// 开头、带反斜杠）、
     * 网站地址写错的返回 null，照旧先打开首页再让网页跳
     *
     * @param appOrigin 外壳加载的网站，比如 https://chat.kunzzgroup.com（带不带路径都行，只取前面）
     */
    public static String startUrl(String appOrigin, String path) {
        if (appOrigin == null || path == null || !path.startsWith("/") || path.startsWith("//") || path.contains("\\")) {
            return null;
        }
        try {
            URI site = new URI(appOrigin);
            if (site.getScheme() == null || site.getRawAuthority() == null) {
                return null;
            }
            return site.getScheme() + "://" + site.getRawAuthority() + path;
        } catch (URISyntaxException e) {
            return null;
        }
    }

    private static int port(URI uri) {
        if (uri.getPort() != -1) {
            return uri.getPort();
        }
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : "http".equalsIgnoreCase(uri.getScheme()) ? 80 : -1;
    }
}
