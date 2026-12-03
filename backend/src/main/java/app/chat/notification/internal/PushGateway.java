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
        FAILED
    }

    Outcome send(Target target, Push push);
}
