package app.chat.realtime;

import java.util.Collection;
import java.util.Set;
import java.util.UUID;

/** 谁在线：至少有一个 WebSocket 连接就算在线。第一版只有一个后端实例，状态在内存里（ADR-0007）。 */
public interface Presence {

    /** 桌面版连 WebSocket 时在 STOMP CONNECT 里带的头：值是 desktop */
    String CLIENT_HEADER = "chat-client";

    boolean isOnline(UUID userId);

    Set<UUID> onlineAmong(Collection<UUID> userIds);

    /**
     * 这些人里桌面版正连着的：他们经 WebSocket 的 notification 事件收到系统通知，
     * 不用再给浏览器推送（同一台电脑上会弹两条，点浏览器那条还会另开一个 Chat 窗口）。
     */
    Set<UUID> onDesktopAmong(Collection<UUID> userIds);

    /**
     * 这些人里正看着这个会话的：至少一台设备上打开着它、窗口在前台、人没离开（页面自己报的，见 docs/events.md）。
     * 他们哪台设备都不用弹这个会话的通知。
     */
    Set<UUID> viewingAmong(Collection<UUID> userIds, UUID conversationId);

    /** 这些人里自己设了「请勿打扰」的（不管连没连着）：消息通知、来电响铃都静音 */
    Set<UUID> doNotDisturbAmong(Collection<UUID> userIds);

    /** 这些人里自己设了「显示为离线」的（不管连没连着）：读了消息、正在打字都不告诉别人，他们也看不到别人读没读 */
    Set<UUID> hiddenAmong(Collection<UUID> userIds);
}
