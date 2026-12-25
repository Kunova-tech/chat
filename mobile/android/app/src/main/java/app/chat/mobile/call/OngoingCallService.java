package app.chat.mobile.call;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import app.chat.mobile.MainActivity;
import app.chat.mobile.R;

/**
 * 通话中的前台服务：通知栏常驻「通话中」（点了回 App），App 切到后台、锁屏时麦克风和声音不断。
 * 网页进通话时（callStarted）启动，离开时（callEnded）停；App 从最近任务里划掉时跟着停（manifest 里 stopWithTask）。
 *
 * 安卓 14 起麦克风类的前台服务要先有录音权限。网页进通话时权限框可能还没点（WebView 的 getUserMedia 才问），
 * 所以先普通地启动服务，每秒看一次，权限有了再升成前台服务（App 这时在前台，允许）。
 */
public class OngoingCallService extends Service {

    static final String EXTRA_VIDEO = "video";
    private static final String CHANNEL = "ongoing_call";
    private static final String TAG = "ChatCall";
    private static final int ID = 2;
    /** 最多等这么久让人点权限框 */
    private static final int MAX_WAIT_SECONDS = 60;

    private final Handler handler = new Handler(Looper.getMainLooper());
    static final String EXTRA_NATIVE = "native";
    private boolean video;
    /** 原生通话（call/live）：点通知回到原生通话画面，不是聊天 */
    private boolean nativeCall;
    private int waited;
    private int promotedTypes = -1;
    /** 这通电话从什么时候算起（通知上的计时）。权限来晚了通知会重新发一次，不能又从 00:00 开始 */
    private static long startedAt;

    public static void start(Context context, boolean video) {
        start(context, video, false);
    }

    public static void start(Context context, boolean video, boolean nativeCall) {
        Intent intent = new Intent(context, OngoingCallService.class).putExtra(EXTRA_VIDEO, video).putExtra(EXTRA_NATIVE, nativeCall);
        if (startedAt == 0) {
            startedAt = System.currentTimeMillis();
        }
        try {
            context.startService(intent);
        } catch (IllegalStateException e) {
            // App 已经在后台（不让启动服务）：这次通话切后台可能会断，网页照常
            Log.w(TAG, "call service not started");
        }
    }

    public static void stop(Context context) {
        startedAt = 0;
        context.stopService(new Intent(context, OngoingCallService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        video = intent != null && intent.getBooleanExtra(EXTRA_VIDEO, false);
        boolean wasNative = nativeCall;
        nativeCall = intent != null && intent.getBooleanExtra(EXTRA_NATIVE, false);
        if (wasNative != nativeCall) {
            // 点通知去的地方变了：下面重新升前台服务时换上新的通知
            promotedTypes = -1;
        }
        waited = 0;
        handler.removeCallbacksAndMessages(null);
        promote();
        // 被系统杀掉后不要自己重启：通话（网页里的连接）已经没了
        return START_NOT_STICKY;
    }

    /** 有了权限就升成前台服务；视频通话加上摄像头 */
    private void promote() {
        int types = types();
        if (types == 0) {
            if (++waited <= MAX_WAIT_SECONDS) {
                handler.postDelayed(this::promote, 1000);
            }
            return;
        }
        if (types == promotedTypes) {
            return;
        }
        try {
            ServiceCompat.startForeground(this, ID, notification(), types);
            promotedTypes = types;
        } catch (RuntimeException e) {
            // 系统不让（比如 App 已经到了后台）：不是前台服务也能先用着
            Log.w(TAG, "call service not promoted: " + e.getClass().getSimpleName());
            return;
        }
        // 视频通话的摄像头权限可能晚一点才给：再等等，有了就把摄像头加上
        if (video && (types & cameraType()) == 0 && ++waited <= MAX_WAIT_SECONDS) {
            handler.postDelayed(this::promote, 1000);
        }
    }

    private int types() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            // 老系统不分类型，也不用等权限
            return 1;
        }
        int types = 0;
        if (granted(Manifest.permission.RECORD_AUDIO)) {
            types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        }
        if (video && granted(Manifest.permission.CAMERA)) {
            types |= cameraType();
        }
        // 只有摄像头没有麦克风的情况少见，也照样升
        return types;
    }

    private static int cameraType() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA : 0;
    }

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED;
    }

    private Notification notification() {
        ensureChannel();
        Intent open = new Intent(this, nativeCall ? app.chat.mobile.call.live.NativeCallActivity.class : MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent back = PendingIntent.getActivity(this, 4, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_chat)
            .setContentTitle(getString(R.string.call_ongoing))
            .setContentText(getString(R.string.call_ongoing_hint))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setUsesChronometer(true)
            .setWhen(startedAt)
            .setContentIntent(back)
            .build();
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(CHANNEL) != null) {
            return;
        }
        // 不响不震：只是一直挂在通知栏
        NotificationChannel channel = new NotificationChannel(CHANNEL, getString(R.string.channel_ongoing_call), NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // 划掉 App：通话（网页）跟着没了，服务也停
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        CallAudio.reset(this);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
