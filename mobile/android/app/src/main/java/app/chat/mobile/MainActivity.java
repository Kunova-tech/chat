package app.chat.mobile;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.core.view.WindowCompat;
import app.chat.mobile.call.IncomingCall;
import app.chat.mobile.lock.LockScreen;
import app.chat.mobile.share.ShareInbox;
import app.chat.mobile.update.UpdateCheck;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

public class MainActivity extends BridgeActivity {

    /** 打开 App 时验证身份（网页「个人资料」里开关） */
    LockScreen lockScreen;

    /** 打开时、后台回来超过 4 小时时检查新版本 */
    private UpdateCheck updateCheck;

    /** 点我们自己画的通知、点华为系统代为显示的通知（后端 HmsPushGateway 用同一个 action）：带着站内地址打开 */
    public static final String ACTION_OPEN_URL = "app.chat.mobile.OPEN_URL";
    public static final String EXTRA_URL = "url";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ChatShellPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // 网页默认深色（窗口底色在 styles.xml）；网页加载完会用 setTheme 告诉外壳实际的深浅色
        var controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
        lockScreen = new LockScreen(this, getBridge().getWebView());
        updateCheck = new UpdateCheck(this, getBridge().getServerUrl());
        handleIntent(getIntent());
    }

    @Override
    public void onStart() {
        super.onStart();
        lockScreen.onStart();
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
