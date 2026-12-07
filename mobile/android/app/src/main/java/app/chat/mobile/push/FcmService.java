package app.chat.mobile.push;

import app.chat.mobile.call.CallPayload;
import app.chat.mobile.call.IncomingCall;
import androidx.annotation.NonNull;
import app.chat.mobile.ChatShellPlugin;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** 谷歌 FCM：后端只发 data 消息，App 关着时也会叫醒这里，由外壳自己画通知 */
public class FcmService extends FirebaseMessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        if ("call_cancel".equals(message.getData().get("type"))) {
            IncomingCall.cancel(this, message.getData().get("callId"));
            return;
        }
        if ("call".equals(message.getData().get("type"))) {
            IncomingCall.show(this, CallPayload.parse(message.getData()));
            return;
        }
        MessageNotifications.handle(this, PushData.parse(message.getData()));
    }

    @Override
    public void onNewToken(@NonNull String token) {
        ChatShellPlugin.onPushToken(PushProviders.FCM, token);
    }
}
