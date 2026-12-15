package app.chat.notification.internal;

/**
 * 把一条推送交给浏览器厂商的推送服务。正式实现是 {@link HttpPushGateway}；测试里换成记录下来的假实现。
 */
public interface PushGateway {

    /** 浏览器订阅时给的地址和两把钥匙（base64url） */
    record Target(String endpoint, String p256dh, String auth) {
    }

    /**
     * @param payload 明文 JSON，由实现负责加密
     * @param topic   同一个 topic 还没送达的旧推送会被新的替换（每个会话一个）
     * @param urgent  @我 和私聊是 high，手机省电模式下也尽快送
     */
    record Push(byte[] payload, String topic, boolean urgent) {
    }

    enum Outcome {
        /** 推送服务收下了 */
        SENT,
        /** 订阅已经失效（用户取消了通知权限、清了浏览器数据），删掉 */
        GONE,
        /** 暂时失败，下次再说 */
        FAILED,
        /**
         * 这台设备不收这种推送，没发（iPhone 的 VoIP token 只收来电，别的发过去 iOS 会杀掉 App；普通 token 不收来电）。
         * 设备留着，也不算失败。只有原生推送会这样
         */
        SKIPPED
    }

    Outcome send(Target target, Push push);
}
