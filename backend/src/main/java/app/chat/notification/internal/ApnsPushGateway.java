package app.chat.notification.internal;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * iPhone App 的普通推送 token（provider apns）。内容见 docs/events.md「原生推送（iPhone）」。
 * <ul>
 *   <li>新消息、日历提醒、测试通知（MESSAGE）：由 iOS 直接弹通知（App 被划掉也能弹），按会话归成一组；</li>
 *   <li>已读（READ）、取消来电（CALL_CANCEL）：静默推送，App 在后台醒来自己处理，iOS 可能延迟或不送；</li>
 *   <li>来电（CALL）不走这里：苹果规定来电要用 VoIP 推送（{@link ApnsVoipGateway}），这里跳过。</li>
 * </ul>
 */
@Component
class ApnsPushGateway implements NativePushGateway {

    private final ApnsClient client;

    ApnsPushGateway(ApnsClient client) {
        this.client = client;
    }

    @Override
    public String provider() {
        return "apns";
    }

    @Override
    public boolean configured() {
        return client.configured();
    }

    @Override
    public PushGateway.Outcome send(String token, NativePushSender.NativePush push) {
        return send(new NativePushSender.Device(null, null, provider(), token), push);
    }

    @Override
    public PushGateway.Outcome send(NativePushSender.Device device, NativePushSender.NativePush push) {
        var request = switch (push.kind()) {
            case MESSAGE -> alert(push);
            case READ, CALL_CANCEL -> background(push);
            case CALL -> null;
        };
        if (request == null) {
            return PushGateway.Outcome.SKIPPED;
        }
        return client.send(device.token(), device.sandbox(), request);
    }

    /**
     * 弹通知：标题和正文放进 aps.alert，别的字段（url、conversationId、mention……，都是字符串）原样放在最外层给 App 点开时用。
     * 私聊和 @我（urgent）是「时效性」通知，专注模式下也能弹；提示音选了「关」的不带 sound
     */
    ApnsClient.Request alert(NativePushSender.NativePush push) {
        var data = push.data();
        var alert = new LinkedHashMap<String, Object>();
        alert.put("title", data.getOrDefault("title", ""));
        alert.put("body", data.getOrDefault("body", ""));
        var aps = new LinkedHashMap<String, Object>();
        aps.put("alert", alert);
        // 同一个会话的通知在通知中心叠成一组；日历提醒、测试通知没有会话，按 collapseKey 分组
        aps.put("thread-id", data.getOrDefault("conversationId", push.collapseKey()));
        if (!Sounds.OFF.equals(data.get("sound"))) {
            aps.put("sound", "default");
        }
        if (push.urgent()) {
            aps.put("interruption-level", "time-sensitive");
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("aps", aps);
        data.forEach((key, value) -> {
            if (!key.equals("title") && !key.equals("body")) {
                body.put(key, value);
            }
        });
        return new ApnsClient.Request("alert", client.topic(), push.urgent() ? 10 : 5, push.collapseKey(), null, body);
    }

    /** 静默推送：aps 里只有 content-available，字段（type、conversationId、seq 或 callId）放在最外层。苹果规定优先级只能是 5 */
    ApnsClient.Request background(NativePushSender.NativePush push) {
        var body = new LinkedHashMap<String, Object>();
        body.put("aps", Map.of("content-available", 1));
        body.putAll(push.data());
        return new ApnsClient.Request("background", client.topic(), 5, null, null, body);
    }
}
