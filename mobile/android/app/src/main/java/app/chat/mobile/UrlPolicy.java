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

    private static int port(URI uri) {
        if (uri.getPort() != -1) {
            return uri.getPort();
        }
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : "http".equalsIgnoreCase(uri.getScheme()) ? 80 : -1;
    }
}
