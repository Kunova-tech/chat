package app.chat.notification.internal;

import java.util.Map;
import java.util.UUID;

/**
 * 把一条原生推送发给安卓手机（谷歌 FCM 或华为推送）。正式实现是 {@link NativePushDispatcher}，按设备是哪家分给对应的
 * {@link NativePushGateway}；测试里换成记录下来的假实现。
 */
public interface NativePushSender {

    /** 来电响 30 秒（ADR-0022）：来电、取消来电的推送过了这么久还没送到就作废 */
    int RING_TTL_SECONDS = 30;

    /** native_push_devices 里的一行 */
    record Device(UUID id, UUID userId, String provider, String token) {
    }

    enum Kind {
        /** 新消息：外壳弹通知 */
        MESSAGE,
        /** 别处读过了：外壳不弹，清掉这个会话的通知 */
        READ,
        /** 来电：外壳响铃、弹全屏来电界面（高优先级） */
        CALL,
        /** 来电不用再响了（接了、拒了、超时、取消）：外壳收掉来电界面 */
        CALL_CANCEL
    }

    /**
     * @param data        全是字符串（FCM 和华为的 data 都只收字符串），字段见 docs/events.md「原生推送（安卓）」
     * @param collapseKey 同一个 key 还没送达的旧推送会被新的替换
     * @param urgent      @我 和私聊是高优先级，手机省电模式下也尽快送
     */
    record NativePush(Kind kind, Map<String, String> data, String collapseKey, boolean urgent) {

        /** 来电和取消来电：只在响铃那一会儿有用 */
        boolean ringing() {
            return kind == Kind.CALL || kind == Kind.CALL_CANCEL;
        }
    }

    PushGateway.Outcome send(Device device, NativePush push);
}
