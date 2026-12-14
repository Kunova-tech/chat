package app.chat.notification.internal;

import app.chat.realtime.Presence;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * 新消息、来电、日历提醒要发浏览器推送给谁的哪些订阅。
 * 桌面版正连着的人不发：桌面版经 WebSocket 的 notification 事件自己弹通知，再发浏览器推送，
 * 同一台电脑上会弹两条，点了浏览器那条，浏览器里没开着 Chat 就会另开一个 Chat 窗口。
 * 桌面版断线（节能模式、睡眠）时算不在线，照常发浏览器推送。测试推送不走这里，所有订阅都发。
 */
@Component
class WebPushTargets {

    private final NotificationRepository repository;
    private final Presence presence;

    WebPushTargets(NotificationRepository repository, Presence presence) {
        this.repository = repository;
        this.presence = presence;
    }

    List<NotificationRepository.Subscription> of(Collection<UUID> userIds) {
        var rest = new HashSet<>(userIds);
        rest.removeAll(presence.onDesktopAmong(userIds));
        return rest.isEmpty() ? List.of() : repository.subscriptions(rest);
    }
}
