package app.chat.mobile;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import app.chat.mobile.call.IncomingCall;
import app.chat.mobile.camera.CaptureChromeClient;
import app.chat.mobile.lock.LockScreen;
import app.chat.mobile.share.ShareInbox;
import app.chat.mobile.update.UpdateCheck;
import app.chat.mobile.video.VideoFullscreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {

    /** 启动画面（Chat 图标）留到网页画好第一屏（网页调 ChatShell.appReady），不再露出网页还在下载时的空白页；最多留这么久 */
    private static final long SPLASH_MAX_MS = 8000;

    /** 网页说第一屏画好了（ChatShellPlugin.appReady 设） */
    static volatile boolean webReady = false;

    /** 我们自己盖在网页上的 logo 画面（有的手机不画系统的启动画面，比如小米） */
    private View bootCover;
    private final Handler bootHandler = new Handler(Looper.getMainLooper());

    /** 打开 App 时验证身份（网页「个人资料」里开关） */
    LockScreen lockScreen;

    /** 系统相机、照片选择器、选文件（网页的 &lt;input type=file&gt; 和原生相册面板都用） */
    CaptureChromeClient capture;

    /** 看视频全屏（网页的 video.requestFullscreen） */
    private VideoFullscreen videoFullscreen;

    /** 打开时、后台回来超过 4 小时时检查新版本 */
    private UpdateCheck updateCheck;

    /** 点我们自己画的通知、点华为系统代为显示的通知（后端 HmsPushGateway 用同一个 action）：带着站内地址打开 */
    public static final String ACTION_OPEN_URL = "app.chat.mobile.OPEN_URL";
    public static final String EXTRA_URL = "url";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // 要在 super.onCreate 之前。系统的启动画面（有的手机牌子不画）一出来就换成我们自己盖的 logo 画面：
        // 两个用同一张图、同样大小、同一个位置，看起来是同一个画面；我们这个留到网页画好第一屏
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        webReady = false;
        splash.setOnExitAnimationListener(view -> view.remove());
        registerPlugin(ChatShellPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        showBootCover();
        // 网页默认深色（窗口底色在 styles.xml）；网页加载完会用 setTheme 告诉外壳实际的深浅色
        var controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
        // 网页里的拍照、录像用系统相机，原图原视频留在相册（Capacitor 自带的做法在新安卓上开不了相机）
        capture = new CaptureChromeClient(getBridge());
        getBridge().getWebView().setWebChromeClient(capture);
        videoFullscreen = new VideoFullscreen(this, getBridge().getWebView());
        capture.setFullscreen(videoFullscreen);
        // 返回键：要在锁屏、必须更新之前登记（后登记的先处理，它们盖着时由它们处理）
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                onBack();
            }
        });
        lockScreen = new LockScreen(this, getBridge().getWebView());
        updateCheck = new UpdateCheck(this, getBridge().getServerUrl());
        handleIntent(getIntent());
    }

    /**
     * 盖一层深色底、正中间 Chat 图标的画面（和系统启动画面一样：图 288dp，图案在中间 192dp 里），
     * 网页说第一屏画好了（webReady）就淡出；最多等 SPLASH_MAX_MS，连不上服务器时露出「连不上」页
     */
    private void showBootCover() {
        ViewGroup root = findViewById(android.R.id.content);
        FrameLayout cover = new FrameLayout(this);
        cover.setBackgroundColor(ContextCompat.getColor(this, R.color.chat_night));
        // 盖着的时候点不到下面的网页
        cover.setClickable(true);
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher_foreground);
        int size = Math.round(288 * getResources().getDisplayMetrics().density);
        cover.addView(logo, new FrameLayout.LayoutParams(size, size, Gravity.CENTER));
        root.addView(cover, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        bootCover = cover;
        long until = SystemClock.uptimeMillis() + SPLASH_MAX_MS;
        bootHandler.post(new Runnable() {
            @Override
            public void run() {
                if (bootCover == null) {
                    return;
                }
                if (webReady || SystemClock.uptimeMillis() >= until) {
                    hideBootCover();
                } else {
                    bootHandler.postDelayed(this, 50);
                }
            }
        });
    }

    private void hideBootCover() {
        View cover = bootCover;
        bootCover = null;
        if (cover == null) {
            return;
        }
        cover.animate().alpha(0f).setDuration(180).withEndAction(() -> {
            if (cover.getParent() instanceof ViewGroup parent) {
                parent.removeView(cover);
            }
        }).start();
    }

    @Override
    public void onStart() {
        super.onStart();
        lockScreen.onStart();
        if (lockScreen.isLocked()) {
            // 全屏的视频盖在整个窗口最上面，也会挡住锁屏：先退出
            videoFullscreen.exit();
            // 相册面板是单独的窗口，会盖在锁屏上面：先收起来
            ChatShellPlugin plugin = shell();
            if (plugin != null) {
                plugin.closeGallerySheet();
            }
        }
        updateCheck.onStart();
    }

    @Override
    public void onStop() {
        super.onStop();
        lockScreen.onStop();
        updateCheck.onStop();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        AppState.setForeground(true);
    }

    @Override
    public void onPause() {
        super.onPause();
        AppState.setForeground(false);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        if (ShareInbox.isShare(intent)) {
            // 别的 App 分享进来：先收下，再让网页打开「选个聊天」的页面来取
            ShareInbox.receive(this, intent);
            intent.setAction(null);
            ChatShellPlugin plugin = shell();
            if (plugin != null) {
                plugin.navigate("/share");
            }
            return;
        }
        String ringing = IncomingCall.callToDismissOnOpen(intent.getAction(), intent.getStringExtra(IncomingCall.EXTRA_CALL_ID));
        if (ringing != null) {
            // 点了接听：先收起来电通知和来电界面，铃声马上停
            IncomingCall.cancel(this, ringing);
        }
        if (IncomingCall.ACTION_ACCEPT.equals(intent.getAction())) {
            // 来电点了接听：网页跳到那个聊天，再接这个通话（网页的 callStore 保证同一个通话只 join 一次）
            intent.setAction(null);
            ChatShellPlugin plugin = shell();
            String callId = intent.getStringExtra(IncomingCall.EXTRA_CALL_ID);
            String url = intent.getStringExtra(IncomingCall.EXTRA_URL);
            // 开发版的模拟来电没有真的聊天，不跳
            if (plugin != null && url != null && callId != null && !callId.startsWith(IncomingCall.DEBUG_PREFIX)) {
                plugin.navigate(url);
            }
            ChatShellPlugin.onCall("accept", callId, intent.getStringExtra(IncomingCall.EXTRA_CONVERSATION_ID));
            return;
        }
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            // 点了聊天室的链接：换成站内地址让网页跳（开发版也认正式网站的链接，跳到它自己加载的开发网站里）
            String path = UrlPolicy.pathForAppLink(intent.getData().toString(), BuildConfig.PUBLIC_SITE);
            intent.setAction(null);
            ChatShellPlugin plugin = shell();
            if (plugin != null && path != null) {
                plugin.navigate(path);
            }
            return;
        }
        if (!ACTION_OPEN_URL.equals(intent.getAction())) {
            return;
        }
        String url = intent.getStringExtra(EXTRA_URL);
        // 同一个通知不要在转屏重建时再跳一次
        intent.setAction(null);
        ChatShellPlugin plugin = shell();
        if (plugin != null && url != null) {
            plugin.navigate(url);
        }
    }

    /** 系统返回键：交给网页（关弹窗、回上一级），网页没在听时 WebView 后退，退不了放到后台 */
    private void onBack() {
        // 看视频全屏时：先退出全屏（网页那边收到 fullscreenchange），不再往下传
        if (videoFullscreen != null && videoFullscreen.exit()) {
            return;
        }
        ChatShellPlugin plugin = shell();
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        boolean canGoBack = webView != null && webView.canGoBack();
        switch (BackPolicy.decide(plugin != null && plugin.onBack(), canGoBack)) {
            case WEB:
                break;
            case HISTORY:
                webView.goBack();
                break;
            case MINIMIZE:
                moveTaskToBack(true);
                break;
        }
    }

    /** 正在看视频全屏：外壳配主题色时窗口底色保持黑的 */
    boolean isVideoFullscreen() {
        return videoFullscreen != null && videoFullscreen.isShowing();
    }

    /** 网页点「检查更新」（主线程调） */
    void checkForUpdate(java.util.function.Consumer<String> result) {
        updateCheck.checkNow(result);
    }

    private ChatShellPlugin shell() {
        if (getBridge() == null) {
            return null;
        }
        PluginHandle handle = getBridge().getPlugin("ChatShell");
        return handle == null ? null : (ChatShellPlugin) handle.getInstance();
    }
}
