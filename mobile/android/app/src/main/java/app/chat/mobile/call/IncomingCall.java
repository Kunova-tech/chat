package app.chat.mobile.call;

import android.app.Notification;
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
import app.chat.mobile.AppState;
import app.chat.mobile.ChatShellPlugin;
import app.chat.mobile.MainActivity;
import app.chat.mobile.R;
import app.chat.mobile.push.NoticeRoom;

/**
 * 来电：系统来电样式的通知（接听 / 拒绝），锁屏时直接亮屏打开来电界面（IncomingCallActivity）。30 秒没接自己消失。
 * App 在前台时不弹：网页自己响铃（spec「审阅后补充的决定」第 1 条）。
 * 接听打开 App 并告诉网页（call 事件，accept）；拒绝不打开 App，外壳自己调后端拒绝（CallDecline），App 开着时也告诉网页。
 */
public final class IncomingCall {

    public static final String ACTION_ACCEPT = "app.chat.mobile.CALL_ACCEPT";
    public static final String ACTION_DECLINE = "app.chat.mobile.CALL_DECLINE";
    public static final String EXTRA_CALL_ID = "callId";
    public static final String EXTRA_CONVERSATION_ID = "conversationId";
    public static final String EXTRA_CALLER_NAME = "callerName";
    public static final String EXTRA_URL = "url";
    static final String EXTRA_CALLER_ID = "callerId";
    static final String EXTRA_AVATAR_URL = "callerAvatarUrl";
    static final String EXTRA_DEPARTMENT = "callerDepartment";
    static final String EXTRA_KIND = "kind";

    static final String CHANNEL = "calls";
    /** 免打扰里、或者来电铃声关了：照样弹来电界面，不响不震 */
    static final String CHANNEL_QUIET = "calls_quiet";
    static final long RING_MILLIS = 30_000;
    private static final int ID = 1;
    /** 开发版「模拟来电」的 callId 前缀：后端没有这个通话，拒绝时不用调后端 */
    public static final String DEBUG_PREFIX = "debug-";

    private IncomingCall() {}

    /** App 在前台时网页自己响铃，外壳不弹系统来电界面 */
    public static boolean shouldShowSystemScreen(boolean appInForeground) {
        return !appInForeground;
    }

    /** 每个来电一个通知 tag：取消来电时只收起同一个 callId 的 */
    static String tag(String callId) {
        return "call:" + callId;
    }

    /**
     * 打开 App 的 intent 要收起哪个来电（返回 callId，不用收起返回 null）：点了「接听」（通知上的按钮或来电界面）都要先收起，
     * 不然通知还挂着、铃声一直响到 call_cancel 推送来或者 30 秒超时
     */
    public static String callToDismissOnOpen(String action, String callId) {
        return ACTION_ACCEPT.equals(action) && callId != null && !callId.isEmpty() ? callId : null;
    }

    /** 推送来的来电：App 在前台时不弹 */
    public static void show(Context context, CallPayload call) {
        if (call == null || !shouldShowSystemScreen(AppState.isForeground())) {
            return;
        }
        showNow(context, call);
    }

    /** 不管前台后台都弹（开发版的模拟来电用） */
    public static void showNow(Context context, CallPayload call) {
        if (call == null) {
            return;
        }
        ensureChannel(context);
        String name = call.callerName.isEmpty() ? context.getString(R.string.call_someone) : call.callerName;
        Person caller = new Person.Builder().setName(name).setImportant(true).build();
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, call.silent ? CHANNEL_QUIET : CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_chat)
            .setContentTitle(name)
            .setContentText(context.getString(CallPayload.VIDEO.equals(call.kind) ? R.string.call_incoming_video : R.string.call_incoming))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(true)
            .setAutoCancel(false)
            .setTimeoutAfter(RING_MILLIS)
            .setFullScreenIntent(screen(context, call, name), true)
            .setContentIntent(screen(context, call, name))
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline(context, call), accept(context, call)));
        // 通知堆满了系统会把来电这条直接丢掉（不弹、不响）：先腾出位置
        NoticeRoom.make(context, tag(call.callId));
        Notification notification = builder.build();
        // 渠道的铃声默认只放一遍，短的几秒就没声了：一直重复，直到接听、拒绝、对方挂断或 30 秒没接
        notification.flags |= Notification.FLAG_INSISTENT;
        try {
            NotificationManagerCompat.from(context).notify(tag(call.callId), ID, notification);
        } catch (SecurityException e) {
            // 没有通知权限：响不了。App 开着的话网页里还有来电提醒
        }
    }

    /** 收起这个来电的通知和来电界面（取消来电、接听、拒绝）；别的 callId 的不动，已经收起的什么也不做 */
    public static void cancel(Context context, String callId) {
        if (callId == null) {
            return;
        }
        NotificationManagerCompat.from(context).cancel(tag(callId), ID);
        IncomingCallActivity.finishIfShowing(callId);
    }

    /** 接听：打开 App（MainActivity 收到后让网页跳到会话、发 call 事件） */
    static PendingIntent accept(Context context, CallPayload call) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(ACTION_ACCEPT)
            .putExtra(EXTRA_CALL_ID, call.callId)
            .putExtra(EXTRA_CONVERSATION_ID, call.conversationId)
            .putExtra(EXTRA_URL, call.url)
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
            .putExtra(EXTRA_URL, call.url)
            .putExtra(EXTRA_CALLER_ID, call.callerId)
            .putExtra(EXTRA_AVATAR_URL, call.callerAvatarUrl)
            .putExtra(EXTRA_DEPARTMENT, call.callerDepartment)
            .putExtra(EXTRA_KIND, call.kind)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
        return PendingIntent.getActivity(context, 3, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** 拒绝了：收起通知，告诉后端（主叫马上看到「对方已拒绝」），App 开着的话告诉网页别再响。做完调 done */
    static void declined(Context context, String callId, String conversationId, Runnable done) {
        cancel(context, callId);
        ChatShellPlugin.onCall("decline", callId, conversationId);
        if (callId == null || callId.startsWith(DEBUG_PREFIX)) {
            if (done != null) {
                done.run();
            }
            return;
        }
        CallDecline.send(context, callId, done);
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, context.getString(R.string.channel_calls),
                NotificationManager.IMPORTANCE_HIGH);
            channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        }
        if (manager.getNotificationChannel(CHANNEL_QUIET) == null) {
            NotificationChannel quiet = new NotificationChannel(CHANNEL_QUIET, context.getString(R.string.channel_calls_quiet),
                NotificationManager.IMPORTANCE_HIGH);
            quiet.setSound(null, null);
            quiet.enableVibration(false);
            manager.createNotificationChannel(quiet);
        }
    }
}
