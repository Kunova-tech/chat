package app.chat.work.internal;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 「工作」连 AIOS 用的地址和密钥（ADR-0044）。密钥和 AIOS 服务器上的 CHAT_WORK_KEY 一样，不是拿部门名单的那一把：
 * 它能代表员工交结果、验收。只在两边的服务器上，不写进日志。
 */
@ConfigurationProperties("chat.work")
record WorkProperties(String url, String key) {

    private static final String LOCAL = "http://(localhost|127\\.0\\.0\\.1)(:\\d+)?";

    WorkProperties {
        url = url == null ? "" : url.strip().replaceAll("/+$", "");
        key = key == null ? "" : key.strip();
    }

    boolean configured() {
        return !key.isEmpty() && (url.startsWith("https://") || url.matches(LOCAL));
    }

    @Override
    public String toString() {
        return "WorkProperties[url=" + url + "]";
    }
}
