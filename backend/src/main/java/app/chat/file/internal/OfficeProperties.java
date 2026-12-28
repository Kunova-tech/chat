package app.chat.file.internal;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 在线编辑用的文档服务器（Euro-Office，接法和 ONLYOFFICE 一样，ADR-0039）。url 是浏览器打开的地址（单独的域名），
 * apiUrl 是后端取改好的文件用的地址，callbackUrl 是文档服务器连后端用的地址。密钥只在后端和文档服务器，不写进日志。
 */
@ConfigurationProperties("chat.office")
record OfficeProperties(String url, String apiUrl, String callbackUrl, String secret) {

    OfficeProperties {
        url = clean(url);
        apiUrl = clean(apiUrl).isEmpty() ? url : clean(apiUrl);
        callbackUrl = clean(callbackUrl);
    }

    /** 没填时没有「编辑」，看文件照常 */
    boolean configured() {
        return !url.isEmpty() && !callbackUrl.isEmpty() && secret != null && !secret.isBlank();
    }

    private static String clean(String value) {
        return value == null ? "" : value.strip().replaceAll("/+$", "");
    }

    @Override
    public String toString() {
        return "OfficeProperties[url=" + url + "]";
    }
}
