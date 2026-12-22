package app.chat.mobile.push;

import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import java.util.ArrayList;
import java.util.List;

/** 弹通知之前腾位置，规则和原因见 {@link NoticeRules} */
public final class NoticeRoom {

    /** 收通知是异步的：最多等这么久，等不到也照样弹 */
    private static final long WAIT_MILLIS = 500;

    private NoticeRoom() {
    }

    public static void make(Context context, String incomingTag) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        try {
            List<NoticeRules.Notice> old = NoticeRules.toRemove(showing(manager), incomingTag);
            if (old.isEmpty()) {
                return;
            }
            for (NoticeRules.Notice notice : old) {
                manager.cancel(notice.tag, notice.id);
            }
            long deadline = SystemClock.uptimeMillis() + WAIT_MILLIS;
            while (manager.getActiveNotifications().length >= NoticeRules.KEEP && SystemClock.uptimeMillis() < deadline) {
                SystemClock.sleep(20);
            }
        } catch (RuntimeException e) {
            // 有的手机读不到通知列表：不腾了，照样弹
        }
    }

    private static List<NoticeRules.Notice> showing(NotificationManager manager) {
        List<NoticeRules.Notice> list = new ArrayList<>();
        for (StatusBarNotification notice : manager.getActiveNotifications()) {
            Notification n = notice.getNotification();
            boolean keep = notice.isOngoing() || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0
                || Notification.CATEGORY_CALL.equals(n.category);
            list.add(new NoticeRules.Notice(notice.getTag(), notice.getId(), notice.getPostTime(), !keep));
        }
        return list;
    }
}
