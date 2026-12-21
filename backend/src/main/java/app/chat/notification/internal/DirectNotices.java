package app.chat.notification.internal;

import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/**
 * 不是新消息的通知（日历提醒、日报提醒）：每人一份已经写好的通知内容，走和新消息一样的三条路——
 * 桌面版的 WebSocket notification 事件（也记一份给断线重连后补弹）、浏览器推送（桌面版连着的人不发）、安卓推送。
 * 只发一次，失败不重试。谁该收（免打扰、停用）由调用方先筛好。
 */
@Component
class DirectNotices {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final NotificationRepository repository;
    private final PushGateway gateway;
    private final NativePushSender nativeSender;
    private final EventPusher pusher;
    private final RecentNotices recent;
    private final WebPushTargets webTargets;

    DirectNotices(NotificationRepository repository, PushGateway gateway, NativePushSender nativeSender,
                  EventPusher pusher, RecentNotices recent, WebPushTargets webTargets) {
        this.repository = repository;
        this.gateway = gateway;
        this.nativeSender = nativeSender;
        this.pusher = pusher;
        this.recent = recent;
        this.webTargets = webTargets;
    }

    /** topic 是浏览器推送的 Topic 头（最多 32 个字符，同一个 topic 的新推送替换旧的），nativeTag 是安卓通知的替换标记。 */
    void send(Map<UUID, Map<String, Object>> payloads, String topic, String nativeTag) {
        if (payloads.isEmpty()) {
            return;
        }
        // 先定下发哪些浏览器订阅（桌面版连着的人不发），再经 WebSocket 发 notification
        var webSubscriptions = webTargets.of(payloads.keySet());
        payloads.forEach((userId, payload) ->
            pusher.push(List.of(userId), RealtimeEvent.of("notification", null, null, recent.record(userId, null, payload))));
        for (var subscription : webSubscriptions) {
            var bytes = JSON.writeValueAsString(payloads.get(subscription.userId())).getBytes(StandardCharsets.UTF_8);
            var outcome = gateway.send(subscription.target(), new PushGateway.Push(bytes, topic, true));
            switch (outcome) {
                case SENT -> repository.touch(subscription.id());
                case GONE -> repository.delete(subscription.id());
                case FAILED -> {
                    // 只发一次；订阅本身还有效
                }
            }
        }
        for (var device : repository.devices(payloads.keySet())) {
            var push = new NativePushSender.NativePush(NativePushSender.Kind.MESSAGE,
                PushNotifier.nativeData(payloads.get(device.userId())), nativeTag, true);
            var outcome = nativeSender.send(device, push);
            switch (outcome) {
                case SENT -> repository.touchDevice(device.id());
                case GONE -> repository.deleteDevice(device.id());
                case FAILED -> {
                    // 没配那家推送的密钥，或者暂时不通：只发一次，不重试
                }
            }
        }
    }
}
