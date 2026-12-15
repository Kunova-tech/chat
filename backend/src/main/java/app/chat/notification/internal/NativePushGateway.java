package app.chat.notification.internal;

/** 一家推送服务（谷歌 FCM、华为推送、苹果 APNs）。没配密钥时 {@link #configured()} 是 false，什么也不发 */
interface NativePushGateway {

    /** 和 native_push_devices.provider 一样：fcm / hms / apns / apns_voip */
    String provider();

    boolean configured();

    PushGateway.Outcome send(String token, NativePushSender.NativePush push);

    /** 要看设备别的信息（iPhone 的 sandbox：开发版 App 的 token 只能发到苹果的测试服务器）的网关改写这个 */
    default PushGateway.Outcome send(NativePushSender.Device device, NativePushSender.NativePush push) {
        return send(device.token(), push);
    }
}
