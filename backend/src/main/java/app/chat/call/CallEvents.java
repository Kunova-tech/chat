package app.chat.call;

import java.util.Set;
import java.util.UUID;

/**
 * 通话模块对外发的事件（在改库的事务里发出）。通知模块听它们给安卓手机发来电推送、收回来电推送。
 * WebSocket 上的 call.* 事件是另一回事，由通话模块自己推给网页（docs/events.md）。
 */
public final class CallEvents {

    private CallEvents() {
    }

    /**
     * 开始响铃：私聊、小群里发起通话时，除主叫外的成员（calleeIds）都在响。频道开会不响铃，不发这个事件。
     * callerAvatarUrl 是主叫的头像地址，没有照片时为 null。
     */
    public record CallRinging(UUID callId, UUID conversationId, String kind, UUID callerId, String callerName,
                              String callerAvatarUrl, Set<UUID> calleeIds) {
    }

    /** 这些人不用再响了：接了、拒了、超时、主叫取消、在别的设备上处理了、通话结束了。 */
    public record RingingStopped(UUID callId, UUID conversationId, Set<UUID> userIds) {
    }
}
