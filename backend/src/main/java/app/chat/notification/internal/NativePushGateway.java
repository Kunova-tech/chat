package app.chat.notification.internal;

/** 一家推送服务（谷歌 FCM、华为推送）。没配密钥时 {@link #configured()} 是 false，什么也不发 */
interface NativePushGateway {

    /** 和 native_push_devices.provider 一样：fcm / hms */
    String provider();

    boolean configured();

    PushGateway.Outcome send(String token, NativePushSender.NativePush push);
}
