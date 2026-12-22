package app.chat.mobile.push;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import app.chat.mobile.AppState;
import app.chat.mobile.MainActivity;
import app.chat.mobile.R;

/**
 * 系统通知：每个会话一条（tag = 会话 id，新的替换旧的），点开进那个会话。两个渠道：「消息」和「@我」，
 * 用户可以在系统设置里分别调声音。App 在前台时不弹（测试通知除外）；别处读过后清掉。
 */
public final class MessageNotifications {

    static final String CHANNEL_MESSAGES = "messages";
    static final String CHANNEL_MENTIONS = "mentions";
    /** 用户在设置里关了消息提示音：照样弹，不响不震 */
    static final String CHANNEL_QUIET = "messages_quiet";
    private static final int ID = 1;

    private MessageNotifications() {
    }

    public static void handle(Context context, PushData push) {
        if (push == null) {
            return;
        }
        if (push.kind == PushData.Kind.READ) {
            cancel(context, push.conversationId);
        } else if (push.showsPopup(AppState.isForeground())) {
            show(context, push);
        }
    }

    static void show(Context context, PushData push) {
        ensureChannels(context);
        Intent open = new Intent(context, MainActivity.class)
            .setAction(MainActivity.ACTION_OPEN_URL)
            .putExtra(MainActivity.EXTRA_URL, push.url)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(context, push.conversationId.hashCode(), open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context,
            push.silent ? CHANNEL_QUIET : push.mention ? CHANNEL_MENTIONS : CHANNEL_MESSAGES)
            .setSmallIcon(R.drawable.ic_stat_chat)
            .setColor(0xFF7C5CFF)
            .setContentTitle(push.title)
            .setContentText(push.body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(push.body))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(tap);
        NoticeRoom.make(context, push.conversationId);
        try {
            NotificationManagerCompat.from(context).notify(push.conversationId, ID, builder.build());
        } catch (SecurityException e) {
            // 用户没给通知权限：什么也不做
        }
    }

    public static void cancel(Context context, String conversationId) {
        NotificationManagerCompat.from(context).cancel(conversationId, ID);
    }

    static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL_MESSAGES,
            context.getString(R.string.channel_messages), NotificationManager.IMPORTANCE_HIGH));
        manager.createNotificationChannel(new NotificationChannel(CHANNEL_MENTIONS,
            context.getString(R.string.channel_mentions), NotificationManager.IMPORTANCE_HIGH));
        NotificationChannel quiet = new NotificationChannel(CHANNEL_QUIET,
            context.getString(R.string.channel_messages_quiet), NotificationManager.IMPORTANCE_HIGH);
        quiet.setSound(null, null);
        quiet.enableVibration(false);
        manager.createNotificationChannel(quiet);
    }
}
