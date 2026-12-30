package app.chat.identity.internal;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * AIOS（主系统）的地址和拿部门名单用的密钥（ADR-0042），两样都填了才能连。密钥和 AIOS 服务器上的 DEPARTMENT_FEED_KEY 一样，
 * 只在两边的服务器上，不写进日志。正式环境一定是 https；http 只认本机（开发、测试）。
 */
@ConfigurationProperties("chat.aios")
record AiosProperties(String url, String key) {

    private static final String LOCAL = "http://(localhost|127\\.0\\.0\\.1)(:\\d+)?";

    AiosProperties {
        url = url == null ? "" : url.strip().replaceAll("/+$", "");
        key = key == null ? "" : key.strip();
    }

    boolean configured() {
        return !key.isEmpty() && (url.startsWith("https://") || url.matches(LOCAL));
    }

    /** AIOS 的组织架构页：部门在那里新建、改名、删除。 */
    String organizationPage() {
        return url + "/system/core/organization";
    }

    @Override
    public String toString() {
        return "AiosProperties[url=" + url + "]";
    }
}
