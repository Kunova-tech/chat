package app.chat.call.internal;

import org.springframework.boot.context.properties.ConfigurationProperties;

/** LiveKit 服务器的地址和密钥（chat.livekit.*）。密钥只在后端，不发给浏览器，不写进日志。 */
@ConfigurationProperties("chat.livekit")
public record LiveKitProperties(String url, String apiKey, String apiSecret) {

    /** 三项都填了才能通话。正式服务器还没配 LiveKit 时是空的：应用照常启动，只是发起和加入通话回 503。 */
    public boolean configured() {
        return notBlank(url) && notBlank(apiKey) && notBlank(apiSecret);
    }

    static boolean notBlank(String value) {
        return value != null && !value.isBlank();
    }

    @Override
    public String toString() {
        return "LiveKitProperties[url=" + url + "]";
    }
}
