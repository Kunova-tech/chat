package app.chat.notification.internal;

import java.util.LinkedHashMap;
import org.springframework.stereotype.Component;

/**
 * iPhone App 的 VoIP token（PushKit，provider apns_voip）：只发来电。App 收到后马上交给 CallKit 弹系统来电界面、响铃，
 * App 被划掉、锁屏时也一样。iOS 要求每条 VoIP 推送都报一个来电，不报的话会杀掉 App、以后不再送 VoIP 推送，
 * 所以别的推送（新消息、已读、取消来电）一律跳过，连苹果都不找。
 * 内容见 docs/events.md「原生推送（iPhone）」：没有 aps，字段（都是字符串）直接放在最外层。
 */
@Component
class ApnsVoipGateway implements NativePushGateway {

    private final ApnsClient client;

    ApnsVoipGateway(ApnsClient client) {
        this.client = client;
    }

    @Override
    public String provider() {
        return "apns_voip";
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
        if (push.kind() != NativePushSender.Kind.CALL) {
            return PushGateway.Outcome.SKIPPED;
        }
        return client.send(device.token(), device.sandbox(), call(push));
    }

    /** 来电：优先级 10，过期时间 0（送不到就算了，免得过一会儿响一个早就挂了的电话） */
    ApnsClient.Request call(NativePushSender.NativePush push) {
        var body = new LinkedHashMap<String, Object>(push.data());
        return new ApnsClient.Request("voip", client.topic() + ".voip", 10, push.collapseKey(), 0L, body);
    }
}
