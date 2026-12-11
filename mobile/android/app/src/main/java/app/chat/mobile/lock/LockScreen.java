package app.chat.mobile.lock;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import app.chat.mobile.R;

/**
 * 锁屏：盖在网页上面的一整块，网页在下面照常加载，但看不见、点不到。验证通过才拿掉；取消验证就留在锁屏，点「解锁」再试。
 * 开着锁时窗口加 FLAG_SECURE：最近任务里是空白，也不能截屏。
 */
public final class LockScreen {

    public interface Result {
        void done(boolean ok);
    }

    private static final int NIGHT = Color.parseColor("#0c1628");
    private static final int ACCENT = Color.parseColor("#7f85f5");

    private final FragmentActivity activity;
    private final AppLock settings;
    private final View content;
    private View overlay;
    private boolean authenticating = false;
    // 下面三个跟着进程走，不跟着 Activity：按返回键关掉再打开、Activity 被系统重建，都不算冷启动，也不会丢掉「锁着」
    /** 进程刚起来，第一次 onStart 算冷启动 */
    private static boolean coldStart = true;
    /** 切到后台的时间（开机以来的毫秒数，不受改手机时间影响），0 是没去过后台 */
    private static long backgroundedAt = 0;
    /** 锁着还没解开 */
    private static boolean locked = false;
    /** 网页里点了拍照、选文件，外壳正要打开系统相机 / 选文件界面的时间（开机以来的毫秒数），0 是没有 */
    private static long ownScreenLaunchedAt = 0;
    /** 要打开的是录像（多给些时间）还是拍照、选文件 */
    private static long ownScreenGraceMs = LockPolicy.OWN_SCREEN_GRACE_MS;
    /** 这次去后台是去了自己打开的相机、选文件界面；离开期间关过屏幕就作废（照常算后台） */
    private static boolean awayInOwnScreen = false;

    private final OnBackPressedCallback back = new OnBackPressedCallback(false) {
        @Override
        public void handleOnBackPressed() {
            // 锁着时按返回：把 App 放到后台，不露出下面的聊天
            activity.moveTaskToBack(true);
        }
    };

    /** @param content 要盖住的内容（网页） */
    public LockScreen(FragmentActivity activity, View content) {
        this.activity = activity;
        this.settings = new AppLock(activity);
        this.content = content;
        activity.getOnBackPressedDispatcher().addCallback(activity, back);
        listenForScreenOff(activity);
        applySecureFlag();
    }

    public AppLock settings() {
        return settings;
    }

    /** Activity.onStart */
    public void onStart() {
        boolean cold = coldStart;
        coldStart = false;
        if (authenticating) {
            // 输锁屏密码的界面是另一个 Activity，回来时会再走一次 onStart
            return;
        }
        long now = SystemClock.elapsedRealtime();
        boolean ownScreen = awayInOwnScreen && !cold;
        awayInOwnScreen = false;
        ownScreenLaunchedAt = 0;
        boolean due = ownScreen
            ? LockPolicy.shouldLockAfterOwnScreen(settings.enabled(), backgroundedAt, now, settings.afterSeconds(), ownScreenGraceMs)
            : LockPolicy.shouldLock(settings.enabled(), backgroundedAt, now, settings.afterSeconds(), cold);
        if (locked || due) {
            lock();
        }
        backgroundedAt = 0;
    }

    /** 锁屏正盖着 */
    public boolean isLocked() {
        return locked;
    }

    /** Activity.onStop */
    public void onStop() {
        if (!authenticating && !locked) {
            backgroundedAt = SystemClock.elapsedRealtime();
            awayInOwnScreen = LockPolicy.leftForOwnScreen(ownScreenLaunchedAt, backgroundedAt);
        }
        ownScreenLaunchedAt = 0;
    }

    /**
     * 外壳马上要打开系统相机或选文件界面（网页里点了拍照、曲别针）：拍完、选完很快回来不算去了后台，
     * 设成「立即」也不用再验证一次。离开超过 3 分钟、或者中间关过屏幕，照常锁
     */
    public static void openingOwnScreen() {
        openingOwnScreen(false);
    }

    /** @param video 要录像：录像能录 10 分钟，给 11 分钟 */
    public static void openingOwnScreen(boolean video) {
        ownScreenLaunchedAt = SystemClock.elapsedRealtime();
        ownScreenGraceMs = video ? LockPolicy.OWN_VIDEO_GRACE_MS : LockPolicy.OWN_SCREEN_GRACE_MS;
    }

    /** 关屏幕的广播：整个进程只登记一次 */
    private static boolean listeningForScreenOff = false;

    /** 在相机、选文件界面里关了屏幕（多半是人走开了）：回来时照常按设置锁 */
    private static void listenForScreenOff(Context context) {
        if (listeningForScreenOff) {
            return;
        }
        listeningForScreenOff = true;
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent intent) {
                awayInOwnScreen = false;
                ownScreenLaunchedAt = 0;
            }
        };
        ContextCompat.registerReceiver(
            context.getApplicationContext(), receiver, new IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    /** 改设置以后：开着锁就挡住最近任务里的预览 */
    public void applySecureFlag() {
        if (settings.enabled()) {
            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } else {
            activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
    }

    private void lock() {
        locked = true;
        if (overlay == null) {
            overlay = buildOverlay();
            ViewGroup root = activity.findViewById(android.R.id.content);
            root.addView(overlay, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            content.setVisibility(View.INVISIBLE);
            content.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            back.setEnabled(true);
        }
        authenticate(ok -> {
            if (ok) {
                unlock();
            }
        });
    }

    private void unlock() {
        locked = false;
        if (overlay != null) {
            ((ViewGroup) overlay.getParent()).removeView(overlay);
            overlay = null;
        }
        content.setVisibility(View.VISIBLE);
        content.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        back.setEnabled(false);
    }

    /** 弹系统的验证框。网页里打开这个设置时也用它先验证一次 */
    public void authenticate(Result result) {
        if (authenticating) {
            return;
        }
        if (!settings.available()) {
            // 手机的锁屏被关掉了：锁不住，也不该把人关在外面
            result.done(true);
            return;
        }
        authenticating = true;
        BiometricPrompt prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult r) {
                authenticating = false;
                result.done(true);
            }

            @Override
            public void onAuthenticationError(int code, @NonNull CharSequence message) {
                authenticating = false;
                result.done(false);
            }
            // onAuthenticationFailed：指纹没对上，系统框自己会提示再试，不用管
        });
        BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
            .setTitle(activity.getString(R.string.lock_prompt_title))
            .setAllowedAuthenticators(AppLock.authenticators())
            .build();
        prompt.authenticate(info);
    }

    private View buildOverlay() {
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(NIGHT);
        // 吃掉所有点击，不漏到下面的网页
        box.setClickable(true);
        box.setFocusable(true);
        int pad = dp(32);
        box.setPadding(pad, pad, pad, pad);

        ImageView icon = new ImageView(activity);
        icon.setImageResource(R.mipmap.ic_launcher_round);
        box.addView(icon, new LinearLayout.LayoutParams(dp(72), dp(72)));

        TextView title = text(R.string.lock_title, 22, Color.WHITE);
        title.setPadding(0, dp(20), 0, dp(8));
        box.addView(title);

        TextView hint = text(R.string.lock_hint, 15, Color.parseColor("#b8c0d6"));
        hint.setPadding(0, 0, 0, dp(28));
        box.addView(hint);

        Button unlock = new Button(activity);
        unlock.setText(R.string.lock_unlock);
        unlock.setAllCaps(false);
        unlock.setTextColor(Color.WHITE);
        unlock.setBackgroundTintList(ColorStateList.valueOf(ACCENT));
        unlock.setOnClickListener(v -> lock());
        box.addView(unlock, new LinearLayout.LayoutParams(dp(200), ViewGroup.LayoutParams.WRAP_CONTENT));
        return box;
    }

    private TextView text(int res, int sp, int color) {
        TextView view = new TextView(activity);
        view.setText(res);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        view.setTextColor(color);
        view.setGravity(Gravity.CENTER);
        return view;
    }

    private int dp(int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }
}
