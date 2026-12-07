package app.chat.mobile.call;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 来电通知上点了「拒绝」：不打开 App，外壳自己告诉后端（请求在后台线程，用 goAsync 撑到它做完） */
public class CallActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (IncomingCall.ACTION_DECLINE.equals(intent.getAction())) {
            PendingResult pending = goAsync();
            IncomingCall.declined(context, intent.getStringExtra(IncomingCall.EXTRA_CALL_ID),
                intent.getStringExtra(IncomingCall.EXTRA_CONVERSATION_ID), pending::finish);
        }
    }
}
