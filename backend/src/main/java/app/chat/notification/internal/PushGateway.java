package app.chat.notification.internal;

/**
 * 把一条推送交给浏览器厂商的推送服务。正式实现是 {@link HttpPushGateway}；测试里换成记录下来的假实现。
 */
public interface PushGateway {

    /** 浏览器订阅时给的地址和两把钥匙（base64url） */
    record Target(String endpoint, String p256dh, String auth) {

        private static final String APPLE = "https://web.push.apple.com/";

        /** 苹果的推送：iPhone、iPad 主屏幕上的网页版（Mac 上的 Safari 也是它，分不出来） */
        boolean apple() {
            return endpoint.startsWith(APPLE);
        }
    }

    /**
     * @param payload 明文 JSON，由实现负责加密
     * @param topic   同一个 topic 还没送达的旧推送会被新的替换（每个会话一个）
     * @param ttlSeconds 这么久还没送到就作废
     * @param urgent  @我 和私聊是 high，手机省电模式下也尽快送
     */
    record Push(byte[] payload, String topic, boolean urgent, int ttlSeconds) {

        /** 用户一天没开电脑，推送就不要了 */
        static final int DAY_SECONDS = 24 * 60 * 60;

        public Push(byte[] payload, String topic, boolean urgent) {
            this(payload, topic, urgent, DAY_SECONDS);
        }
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
