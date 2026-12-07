package app.chat.mobile.push;

import app.chat.mobile.call.CallPayload;
import app.chat.mobile.call.IncomingCall;
import java.util.Map;
import app.chat.mobile.ChatShellPlugin;
import com.huawei.hms.push.HmsMessageService;
import com.huawei.hms.push.RemoteMessage;

/**
 * 华为推送：新消息是华为系统代为显示的通知消息（不经过这里，除非 App 在前台）；已读同步是透传消息，到这里清通知。
 */
public class HmsService extends HmsMessageService {

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = PushData.jsonToMap(message.getData());
        if (data != null && "call_cancel".equals(data.get("type"))) {
            IncomingCall.cancel(this, data.get("callId"));
            return;
        }
        if (data != null && "call".equals(data.get("type"))) {
            IncomingCall.show(this, CallPayload.parse(data));
            return;
        }
        MessageNotifications.handle(this, data == null ? null : PushData.parse(data));
    }

    @Override
    public void onNewToken(String token) {
        ChatShellPlugin.onPushToken(PushProviders.HMS, token);
    }
}
