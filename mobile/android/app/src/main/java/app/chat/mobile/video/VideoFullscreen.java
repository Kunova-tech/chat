package app.chat.mobile.video;

import android.app.Activity;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebChromeClient.CustomViewCallback;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * 网页里的视频全屏（video.requestFullscreen）。WebView 把全屏的画面交给 onShowCustomView，
 * Capacitor 自带的做法是马上退回去（全屏键按了没反应），这里接住：盖满整个窗口，藏起状态栏和底部导航条，
 * 屏幕不灭，横拍的视频转横屏（问网页视频多大，见 {@link FullscreenRules}）；退出时都还原。
 * 返回键、网页自己退出（document.exitFullscreen）、App 上锁时都退出。
 */
public final class VideoFullscreen {

    private final Activity activity;
    private final WebView webView;

    /** 正在全屏的画面和 WebView 给的回调；没在全屏时都是 null */
    private View shown;
    private CustomViewCallback callback;
    /** 进全屏前的方向设置，退出时还原 */
    private int orientationBefore;
    /** 进全屏前窗口的底色：横屏时摄像头那一条留空（App 的内容都让开它），露出来的是窗口底色，全屏时涂黑，退出时还原。
     * 转屏时外壳会按主题重配底色（ChatShellPlugin.applyTheme），那边看 isShowing 保持黑的 */
    private Drawable backgroundBefore;

    public VideoFullscreen(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
    }

    public boolean isShowing() {
        return shown != null;
    }

    /** WebChromeClient.onShowCustomView */
    public void show(View view, CustomViewCallback cb) {
        if (shown != null) {
            // 已经在全屏：不叠第二层
            cb.onCustomViewHidden();
            return;
        }
        shown = view;
        callback = cb;
        orientationBefore = activity.getRequestedOrientation();
        view.setBackgroundColor(Color.BLACK);
        ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
        backgroundBefore = decor.getBackground();
        activity.getWindow().setBackgroundDrawable(new ColorDrawable(Color.BLACK));
        decor.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(activity.getWindow(), decor);
        // 从边上划一下能临时叫出来，过一会儿自己藏回去
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());
        activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        turnIfWide(view, SIZE_TRIES);
    }

    /** 问网页视频多大最多问几次、隔多久（WebView 交出全屏画面时，网页的 document.fullscreenElement 往往还没设好） */
    private static final int SIZE_TRIES = 20;
    private static final long SIZE_RETRY_MS = 100;

    /** 横拍的转横屏；网页还答不上来（全屏还没设好、视频还不知道多大）就过一会儿再问 */
    private void turnIfWide(View view, int triesLeft) {
        webView.evaluateJavascript(FullscreenRules.SIZE_SCRIPT, result -> {
            // 问回来时可能已经退出了
            if (shown != view) {
                return;
            }
            if (FullscreenRules.known(result)) {
                if (FullscreenRules.landscape(result)) {
                    activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                }
            } else if (triesLeft > 1) {
                view.postDelayed(() -> turnIfWide(view, triesLeft - 1), SIZE_RETRY_MS);
            }
        });
    }

    /** WebChromeClient.onHideCustomView：网页退出了全屏（或者是我们让它退的） */
    public void hide() {
        if (shown == null) {
            return;
        }
        View view = shown;
        shown = null;
        callback = null;
        ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
        decor.removeView(view);
        activity.getWindow().setBackgroundDrawable(backgroundBefore);
        backgroundBefore = null;
        WindowCompat.getInsetsController(activity.getWindow(), decor).show(WindowInsetsCompat.Type.systemBars());
        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        activity.setRequestedOrientation(orientationBefore);
    }

    /** 返回键、上锁时：在全屏就退出并回 true */
    public boolean exit() {
        if (shown == null) {
            return false;
        }
        CustomViewCallback cb = callback;
        // 告诉 WebView 退出全屏（网页收到 fullscreenchange）；它不一定再调 onHideCustomView，自己也收一下
        if (cb != null) {
            cb.onCustomViewHidden();
        }
        hide();
        return true;
    }
}
