package app.chat.mobile;

import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import app.chat.mobile.call.IncomingCall;
import app.chat.mobile.camera.CaptureChromeClient;
import app.chat.mobile.download.WebDownloads;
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

    /** 网页说好了以后再等这么久才露出网页：WebView 真正画到屏幕上比网页里慢几帧，不然会先闪一下网页自己的加载 logo */
    private static final long WEB_SETTLE_MS = 150;
    private static volatile long webReadyAt = 0;

    /** ChatShellPlugin.appReady 调 */
    static void markWebReady() {
        webReadyAt = SystemClock.uptimeMillis();
        webReady = true;
    }

    /** 网页好了、而且已经过了 WEB_SETTLE_MS */
    private static boolean shownReady() {
        return webReady && SystemClock.uptimeMillis() - webReadyAt >= WEB_SETTLE_MS;
    }

    private final Handler bootHandler = new Handler(Looper.getMainLooper());

    /** 打开 App 时验证身份（网页「个人资料」里开关） */
    LockScreen lockScreen;

    /** 系统相机、照片选择器、选文件（网页的 &lt;input type=file&gt; 和原生相册面板都用） */
    CaptureChromeClient capture;

    /** 看视频全屏（网页的 video.requestFullscreen） */
    private VideoFullscreen videoFullscreen;
    private WebDownloads downloads;

    /** 打开时、后台回来超过 4 小时时检查新版本 */
    private UpdateCheck updateCheck;

    /** 点我们自己画的通知、点华为系统代为显示的通知（后端 HmsPushGateway 用同一个 action）：带着站内地址打开 */
    public static final String ACTION_OPEN_URL = "app.chat.mobile.OPEN_URL";
    public static final String EXTRA_URL = "url";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // 要在 super.onCreate 之前。系统的启动画面一直留到网页画好第一屏（或等太久），网页同时淡入，
        // 中间不交接、不另画第二个 logo（各家手机画的图标大小、位置不一样，交接会跳）
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        webReady = false;
        long keepUntil = SystemClock.uptimeMillis() + SPLASH_MAX_MS;
        splash.setKeepOnScreenCondition(() -> !shownReady() && SystemClock.uptimeMillis() < keepUntil);
        // 不接管收起的动画（setOnExitAnimationListener）：接管时系统把启动画面挪进 App 的窗口，那里位置差一点，logo 会往下跳；
        // 让系统在它自己的窗口里淡出
        registerPlugin(ChatShellPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        holdWebUntilReady();
        // 网页默认深色（窗口底色在 styles.xml）；网页加载完会用 setTheme 告诉外壳实际的深浅色
        var controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
        // 网页里的拍照、录像用系统相机，原图原视频留在相册（Capacitor 自带的做法在新安卓上开不了相机）
        capture = new CaptureChromeClient(getBridge());
        getBridge().getWebView().setWebChromeClient(capture);
        videoFullscreen = new VideoFullscreen(this, getBridge().getWebView());
        capture.setFullscreen(videoFullscreen);
        // 网页里点「下载」：WebView 自己不存文件，交给系统下载（图片进相册）
        downloads = new WebDownloads(this, registerForActivityResult(new ActivityResultContracts.RequestPermission(),
            granted -> downloads.onStorageAnswer(granted)));
        getBridge().getWebView().setDownloadListener(downloads);
        // 返回键：要在锁屏、必须更新之前登记（后登记的先处理，它们盖着时由它们处理）
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                onBack();
            }
        });
        lockScreen = new LockScreen(this, getBridge().getWebView());
        updateCheck = new UpdateCheck(this, getBridge().getServerUrl());
        // 冷启动（点通知、点链接打开 App）：直接打开那个地址，不先打开首页再跳（重建时不算，那次的地址早就跳过了）
        handleIntent(getIntent(), savedInstanceState == null);
    }

    /**
     * 打开 App 的画面只有一个 logo：系统的启动画面（styles.xml 里的 logo_mark），一直留到网页画好第一屏。
     * 不再自己另画一个 logo（0.13.3 自己盖一层、0.13.4 试过窗口底）：各家手机画系统 logo 的位置不一样，
     * 两个 logo 交接时会跳一下。网页先藏着（透明），好了（或等太久）和系统启动画面一起淡入淡出
     */
    private void holdWebUntilReady() {
        View web = getBridge().getWebView();
        web.setAlpha(0f);
        long until = SystemClock.uptimeMillis() + SPLASH_MAX_MS;
        bootHandler.post(new Runnable() {
            @Override
            public void run() {
                if (shownReady() || SystemClock.uptimeMillis() >= until) {
                    web.animate().alpha(1f).setDuration(180).start();
                } else {
                    bootHandler.postDelayed(this, 50);
                }
            }
        });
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
        handleIntent(intent, false);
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

    /**
     * @param coldStart 刚打开 App、网页还没开始加载：通知、链接的地址直接交给 WebView 打开。
     *     以前先打开首页，等「我是谁」、聊天列表都回来、网页挂上监听后才跳过去，再开始拉那个会话的消息，手机网络上要等好几秒
     */
    private void handleIntent(Intent intent, boolean coldStart) {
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
            if (path != null) {
                open(path, coldStart);
            }
            return;
        }
        if (!ACTION_OPEN_URL.equals(intent.getAction())) {
            return;
        }
        String url = intent.getStringExtra(EXTRA_URL);
        // 同一个通知不要在转屏重建时再跳一次
        intent.setAction(null);
        if (url != null) {
            open(url, coldStart);
        }
    }

    /** 跳到站内地址：冷启动时直接让 WebView 打开（首页那次加载刚发出去，换掉它不费什么），已经开着时交给网页跳 */
    private void open(String path, boolean coldStart) {
        String start = coldStart && getBridge() != null ? UrlPolicy.startUrl(getBridge().getServerUrl(), path) : null;
        if (start != null) {
            getBridge().getWebView().loadUrl(start);
            return;
        }
        ChatShellPlugin plugin = shell();
        if (plugin != null) {
            plugin.navigate(path);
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
