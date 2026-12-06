package app.chat.mobile.call;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import app.chat.mobile.ChatShellPlugin;
import app.chat.mobile.MainActivity;
import app.chat.mobile.R;

/**
 * 来电：系统来电样式的通知（接听 / 拒绝），锁屏时直接亮屏打开来电界面（IncomingCallActivity）。30 秒没接自己消失。
 * 接听打开 App 并告诉网页（call 事件，accept）；拒绝只告诉网页（App 开着时），不打开 App。
 */
public final class IncomingCall {

    public static final String ACTION_ACCEPT = "app.chat.mobile.CALL_ACCEPT";
    public static final String ACTION_DECLINE = "app.chat.mobile.CALL_DECLINE";
    public static final String EXTRA_CALL_ID = "callId";
    public static final String EXTRA_CONVERSATION_ID = "conversationId";
    public static final String EXTRA_CALLER_NAME = "callerName";

    static final String CHANNEL = "calls";
    static final long RING_MILLIS = 30_000;
    private static final String TAG = "call";
    private static final int ID = 1;

    private IncomingCall() {}

    public static void show(Context context, CallPayload call) {
        if (call == null) {
            return;
        }
        ensureChannel(context);
        String name = call.callerName.isEmpty() ? context.getString(R.string.call_someone) : call.callerName;
        Person caller = new Person.Builder().setName(name).setImportant(true).build();
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_chat)
            .setContentTitle(name)
            .setContentText(context.getString(R.string.call_incoming))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(true)
            .setAutoCancel(false)
            .setTimeoutAfter(RING_MILLIS)
            .setFullScreenIntent(screen(context, call, name), true)
            .setContentIntent(screen(context, call, name))
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline(context, call), accept(context, call)));
        try {
            NotificationManagerCompat.from(context).notify(TAG, ID, builder.build());
        } catch (SecurityException e) {
            // 没有通知权限：响不了，项目 3 再考虑别的提醒方式
        }
    }

    public static void dismiss(Context context) {
        NotificationManagerCompat.from(context).cancel(TAG, ID);
    }

    /** 接听：打开 App（MainActivity 收到后发 call 事件给网页） */
    static PendingIntent accept(Context context, CallPayload call) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(ACTION_ACCEPT)
            .putExtra(EXTRA_CALL_ID, call.callId)
            .putExtra(EXTRA_CONVERSATION_ID, call.conversationId)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(context, 1, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** 拒绝：不打开 App */
    static PendingIntent decline(Context context, CallPayload call) {
        Intent intent = new Intent(context, CallActionReceiver.class)
            .setAction(ACTION_DECLINE)
            .putExtra(EXTRA_CALL_ID, call.callId)
            .putExtra(EXTRA_CONVERSATION_ID, call.conversationId);
        return PendingIntent.getBroadcast(context, 2, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent screen(Context context, CallPayload call, String name) {
        Intent intent = new Intent(context, IncomingCallActivity.class)
            .putExtra(EXTRA_CALL_ID, call.callId)
            .putExtra(EXTRA_CONVERSATION_ID, call.conversationId)
            .putExtra(EXTRA_CALLER_NAME, name)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        return PendingIntent.getActivity(context, 3, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** 拒绝了：收起通知，App 开着的话告诉网页 */
    static void declined(Context context, String callId, String conversationId) {
        dismiss(context);
        ChatShellPlugin.onCall("decline", callId, conversationId);
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(CHANNEL) != null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(CHANNEL, context.getString(R.string.channel_calls), NotificationManager.IMPORTANCE_HIGH);
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        channel.enableVibration(true);
        manager.createNotificationChannel(channel);
    }
}
