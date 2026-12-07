package app.chat.call.internal;

import org.springframework.boot.context.properties.ConfigurationProperties;

/** LiveKit 服务器的地址和密钥（chat.livekit.*）。密钥只在后端，不发给浏览器，不写进日志。 */
@ConfigurationProperties("chat.livekit")
public record LiveKitProperties(String url, String apiKey, String apiSecret) {

    @Override
    public String toString() {
        return "LiveKitProperties[url=" + url + "]";
    }
}
