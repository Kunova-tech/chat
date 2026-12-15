package app.chat.notification.internal;

import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/** 按设备是哪家推送（fcm / hms / apns / apns_voip），交给对应的网关。那家没配密钥时算暂时失败（设备留着，配好后就能收到） */
@Component
class NativePushDispatcher implements NativePushSender {

    private final Map<String, NativePushGateway> gateways;

    NativePushDispatcher(List<NativePushGateway> gateways) {
        this.gateways = gateways.stream().collect(Collectors.toMap(NativePushGateway::provider, Function.identity()));
    }

    @Override
    public PushGateway.Outcome send(Device device, NativePush push) {
        var gateway = gateways.get(device.provider());
        if (gateway == null || !gateway.configured()) {
            return PushGateway.Outcome.FAILED;
        }
        return gateway.send(device, push);
    }
}
