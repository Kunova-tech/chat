package app.chat.mobile;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.provider.Settings;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import app.chat.mobile.call.CallAudio;
import app.chat.mobile.call.CallPayload;
import app.chat.mobile.call.IncomingCall;
import app.chat.mobile.call.OngoingCallService;
import app.chat.mobile.gallery.GalleryRules;
import app.chat.mobile.gallery.MediaGallery;
import app.chat.mobile.lock.AppLock;
import app.chat.mobile.push.MessageNotifications;
import app.chat.mobile.push.PushData;
import app.chat.mobile.push.PushProviders;
import app.chat.mobile.share.ShareInbox;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.messaging.FirebaseMessaging;
import com.huawei.hms.aaid.HmsInstanceId;
import java.lang.ref.WeakReference;

/**
 * 网页能调的外壳接口（网页那边是 frontend/src/native/bridge.ts，两边一起改）。
 * 只暴露窄接口，照桌面版 desktop/src/preload.ts 的做法。
 */
@CapacitorPlugin(
    name = "ChatShell",
    permissions = {
        @Permission(alias = ChatShellPlugin.NOTIFICATIONS, strings = { Manifest.permission.POST_NOTIFICATIONS }),
        // 相册面板：13 起分照片、视频两项；14 起再加「只允许选定的照片」，系统弹窗里才有这个选项；12 和以前是读存储
        @Permission(alias = ChatShellPlugin.PHOTOS, strings = { ChatShellPlugin.READ_IMAGES, ChatShellPlugin.READ_VIDEO }),
        @Permission(
            alias = ChatShellPlugin.PHOTOS_PICKED,
            strings = { ChatShellPlugin.READ_IMAGES, ChatShellPlugin.READ_VIDEO, ChatShellPlugin.READ_USER_SELECTED }
        ),
        @Permission(alias = ChatShellPlugin.STORAGE, strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
    }
)
public class ChatShellPlugin extends Plugin {

    static final String NOTIFICATIONS = "notifications";
    static final String PHOTOS = "photos";
    static final String PHOTOS_PICKED = "photosPicked";
    static final String STORAGE = "storage";
    static final String READ_IMAGES = "android.permission.READ_MEDIA_IMAGES";
    static final String READ_VIDEO = "android.permission.READ_MEDIA_VIDEO";
    static final String READ_USER_SELECTED = "android.permission.READ_MEDIA_VISUAL_USER_SELECTED";

    /** 和网页 lib/theme.ts 的 THEME_COLOR 一样：页面底色 */
    static final int DARK_BACKGROUND = Color.parseColor("#0c1628");
    static final int LIGHT_BACKGROUND = Color.parseColor("#f4f5fa");

    /** 推送服务（在 App 自己的进程里）要把新 token 交给网页时用；页面没开时什么也不做，下次打开网页会再要 */
    private static WeakReference<ChatShellPlugin> current = new WeakReference<>(null);

    /** 网页最后一次告诉外壳的深浅色 */
    private boolean light = false;

    @Override
    public void load() {
        current = new WeakReference<>(this);
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("version", BuildConfig.VERSION_NAME);
        result.put("versionCode", BuildConfig.VERSION_CODE);
        result.put("platform", "android");
        result.put("pushProvider", PushProviders.pick(getContext()));
        result.put("dev", BuildConfig.DEV_CHANNEL);
        // 拍照、录像走系统相机，存进相册 DCIM/Chat（camera/CaptureChromeClient）
        result.put("nativeCamera", true);
        // 输入框「+」弹自己的相册面板（gallery/MediaGallery）
        result.put("gallery", true);
        call.resolve(result);
    }

    /** 相册权限现在是哪一档：full / partial / denied（不弹窗） */
    @PluginMethod
    public void galleryAccess(PluginCall call) {
        call.resolve(accessResult(false));
    }

    /**
     * 要相册权限（弹系统的权限窗）。安卓 14 起部分允许时再要一次，系统让用户多选几张。
     * 返回 { access, blocked }：blocked 是系统不再弹窗了（拒绝过两次），只能去设置里开
     */
    @PluginMethod
    public void requestGalleryAccess(PluginCall call) {
        String alias = Build.VERSION.SDK_INT >= 34 ? PHOTOS_PICKED : Build.VERSION.SDK_INT >= 33 ? PHOTOS : STORAGE;
        requestPermissionForAlias(alias, call, "afterGalleryPermission");
    }

    @PermissionCallback
    private void afterGalleryPermission(PluginCall call) {
        call.resolve(accessResult(true));
    }

    private JSObject accessResult(boolean asked) {
        String access = galleryAccessLevel();
        JSObject result = new JSObject();
        result.put("access", access);
        String first = Build.VERSION.SDK_INT >= 33 ? READ_IMAGES : Manifest.permission.READ_EXTERNAL_STORAGE;
        result.put("blocked", asked && GalleryRules.DENIED.equals(access)
            && !androidx.core.app.ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), first));
        return result;
    }

    private String galleryAccessLevel() {
        return GalleryRules.access(
            Build.VERSION.SDK_INT,
            granted(READ_IMAGES),
            granted(READ_VIDEO),
            granted(READ_USER_SELECTED),
            granted(Manifest.permission.READ_EXTERNAL_STORAGE)
        );
    }

    private boolean granted(String permission) {
        return androidx.core.content.ContextCompat.checkSelfPermission(getContext(), permission) == PackageManager.PERMISSION_GRANTED;
    }

    /** 拒绝过两次以后系统不再弹窗：打开这个 App 的系统设置页，让用户自己开 */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    /** 相册的一页：{ offset, limit } → { items, more } */
    @PluginMethod
    public void listGallery(PluginCall call) {
        int offset = Math.max(0, call.getInt("offset", 0));
        int limit = call.getInt("limit", 60);
        new Thread(() -> call.resolve(MediaGallery.list(getContext(), offset, limit))).start();
    }

    /** 相册一项的缩略图：{ id, size } → { base64 }（JPEG） */
    @PluginMethod
    public void galleryThumbnail(PluginCall call) {
        String id = call.getString("id");
        int size = call.getInt("size", 256);
        new Thread(() -> {
            try {
                JSObject result = new JSObject();
                result.put("base64", MediaGallery.thumbnail(getContext(), id, size));
                call.resolve(result);
            } catch (java.io.IOException | RuntimeException e) {
                call.reject("no thumbnail");
            }
        }).start();
    }

    /** 读相册一项原文件的一段：{ id, offset, length } → { base64 }，读到头是空串 */
    @PluginMethod
    public void readGalleryFile(PluginCall call) {
        String id = call.getString("id");
        long offset = call.getLong("offset", 0L);
        int length = call.getInt("length", GalleryRules.MAX_CHUNK);
        new Thread(() -> {
            try {
                JSObject result = new JSObject();
                result.put("base64", MediaGallery.read(getContext(), id, offset, length));
                call.resolve(result);
            } catch (java.io.IOException e) {
                call.reject("not found");
            }
        }).start();
    }

    /** 系统返回键：网页在听 backButton 就交给网页，返回 true；没在听返回 false，由外壳自己处理（见 BackPolicy） */
    boolean onBack() {
        if (!hasListeners("backButton")) {
            return false;
        }
        notifyListeners("backButton", new JSObject());
        return true;
    }

    /** 网页处理返回键到了最上一级（聊天首页）：把 App 放到后台，不关掉 */
    @PluginMethod
    public void minimize(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            getActivity().moveTaskToBack(true);
            call.resolve();
        });
    }

    /** 网页「更多」里的「检查更新」：有新版本外壳自己弹窗，结果告诉网页（latest / available / required / failed / busy） */
    @PluginMethod
    public void checkForUpdate(PluginCall call) {
        if (!(getActivity() instanceof MainActivity)) {
            call.reject("no activity");
            return;
        }
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> activity.checkForUpdate((status) -> {
            JSObject result = new JSObject();
            result.put("status", status);
            call.resolve(result);
        }));
    }

    /** 状态栏、底部手势条：背景跟页面底色一样，图标深浅反过来 */
    @PluginMethod
    public void setTheme(PluginCall call) {
        light = "light".equals(call.getString("theme"));
        getActivity().runOnUiThread(() -> {
            applyTheme();
            call.resolve();
        });
    }

    /** 系统切换深浅色时 Capacitor 的 SystemBars 会按它自己的设置重配一遍，这里再按网页的深浅色配回来 */
    @Override
    protected void handleOnConfigurationChanged(Configuration newConfig) {
        super.handleOnConfigurationChanged(newConfig);
        getActivity().getWindow().getDecorView().post(this::applyTheme);
    }

    private void applyTheme() {
        Window window = getActivity().getWindow();
        View decor = window.getDecorView();
        // 老 WebView 上系统栏的位置是外壳留出来的边，露出来的是窗口底色
        window.setBackgroundDrawable(new ColorDrawable(light ? LIGHT_BACKGROUND : DARK_BACKGROUND));
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
        controller.setAppearanceLightStatusBars(light);
        controller.setAppearanceLightNavigationBars(light);
    }

    /**
     * 这台手机的推送 token，网页拿去登记到后端。先要通知权限（安卓 13 起）。
     * 收不到时返回 { provider: 'none', reason: 'no-services' | 'denied' | 'not-configured' }
     */
    @PluginMethod
    public void getPushToken(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && getPermissionState(NOTIFICATIONS) != PermissionState.GRANTED) {
            requestPermissionForAlias(NOTIFICATIONS, call, "afterNotificationPermission");
            return;
        }
        fetchToken(call);
    }

    @PermissionCallback
    private void afterNotificationPermission(PluginCall call) {
        if (getPermissionState(NOTIFICATIONS) != PermissionState.GRANTED) {
            call.resolve(none("denied"));
            return;
        }
        fetchToken(call);
    }

    private void fetchToken(PluginCall call) {
        String provider = PushProviders.pick(getContext());
        if (PushProviders.FCM.equals(provider)) {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (task.isSuccessful() && task.getResult() != null) {
                    call.resolve(token(PushProviders.FCM, task.getResult()));
                } else {
                    call.resolve(none("not-configured"));
                }
            });
        } else if (PushProviders.HMS.equals(provider)) {
            // 华为的 getToken 会卡住当前线程，不能在主线程上调
            new Thread(() -> {
                try {
                    String token = HmsInstanceId.getInstance(getContext()).getToken(BuildConfig.HMS_APP_ID, "HCM");
                    if (token == null || token.isEmpty()) {
                        // 老的 EMUI 上 token 稍后经 HmsService.onNewToken 给，网页收到 pushToken 事件再登记
                        call.resolve(none("not-configured"));
                    } else {
                        call.resolve(token(PushProviders.HMS, token));
                    }
                } catch (Exception e) {
                    call.resolve(none("not-configured"));
                }
            }).start();
        } else {
            call.resolve(none(PushProviders.reasonWhenNone(getContext())));
        }
    }

    private static JSObject token(String provider, String token) {
        JSObject result = new JSObject();
        result.put("provider", provider);
        result.put("token", token);
        return result;
    }

    private static JSObject none(String reason) {
        JSObject result = new JSObject();
        result.put("provider", PushProviders.NONE);
        result.put("reason", reason);
        return result;
    }

    /** 推送服务换了 token：告诉网页重新登记（网页没开时不管，下次打开会再要 token） */
    public static void onPushToken(String provider, String token) {
        ChatShellPlugin plugin = current.get();
        if (plugin != null) {
            plugin.notifyListeners("pushToken", token(provider, token));
        }
    }

    /**
     * 来电接听 / 拒绝：告诉网页（call 事件）。网页还没加载好时 Capacitor 先存着（冷启动点接听也收得到）；
     * 拒绝时 App 没开就算了（外壳已经自己告诉后端，见 CallDecline）
     */
    public static void onCall(String action, String callId, String conversationId) {
        ChatShellPlugin plugin = current.get();
        if (plugin == null || callId == null || conversationId == null) {
            return;
        }
        JSObject event = new JSObject();
        event.put("action", action);
        event.put("callId", callId);
        event.put("conversationId", conversationId);
        plugin.notifyListeners("call", event, true);
    }

    /** 只有开发版：几秒后弹一个模拟来电（好先锁屏再看） */
    @PluginMethod
    public void debugIncomingCall(PluginCall call) {
        if (!BuildConfig.DEV_CHANNEL) {
            call.reject("dev only");
            return;
        }
        String name = call.getString("callerName", "");
        int delay = Math.max(0, Math.min(call.getInt("delaySeconds", 5), 60));
        CallPayload payload = new CallPayload(IncomingCall.DEBUG_PREFIX + System.currentTimeMillis(), "debug", name == null ? "" : name, null);
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> IncomingCall.showNow(getContext(), payload), delay * 1000L);
        call.resolve();
    }

    /** 网页进了通话：开前台服务（通知栏「通话中」），切到后台、锁屏时通话不断 */
    @PluginMethod
    public void callStarted(PluginCall call) {
        OngoingCallService.start(getContext(), Boolean.TRUE.equals(call.getBoolean("video", false)));
        call.resolve();
    }

    /** 网页离开了通话：关前台服务，声音还原 */
    @PluginMethod
    public void callEnded(PluginCall call) {
        OngoingCallService.stop(getContext());
        CallAudio.reset(getContext());
        call.resolve();
    }

    /** 通话界面的「扬声器」按钮：{ on } */
    @PluginMethod
    public void setSpeaker(PluginCall call) {
        CallAudio.setSpeaker(getContext(), Boolean.TRUE.equals(call.getBoolean("on", false)));
        call.resolve();
    }

    /** 网页里读完一个会话：清掉它的通知 */
    @PluginMethod
    public void clearNotifications(PluginCall call) {
        String conversationId = call.getString("conversationId");
        if (conversationId != null) {
            MessageNotifications.cancel(getContext(), conversationId);
        }
        call.resolve();
    }

    /** 别的 App 分享进来的东西：取一次就清空。文件已经复制到缓存，用 readSharedFile 一段一段读 */
    @PluginMethod
    public void takeSharedItems(PluginCall call) {
        new Thread(() -> call.resolve(ShareInbox.take(getContext()))).start();
    }

    /** 网页把分享的东西放进输入框了：外壳删缓存 */
    @PluginMethod
    public void finishShare(PluginCall call) {
        new Thread(() -> {
            ShareInbox.finish(getContext());
            call.resolve();
        }).start();
    }

    /** 读分享进来的一个文件的一段：{ id, offset, length } → { base64 }，读到头 base64 是空串 */
    @PluginMethod
    public void readSharedFile(PluginCall call) {
        String id = call.getString("id");
        long offset = call.getLong("offset", 0L);
        int length = call.getInt("length", ShareInbox.MAX_CHUNK);
        new Thread(() -> {
            try {
                JSObject result = new JSObject();
                result.put("base64", ShareInbox.read(getContext(), id, offset, length));
                call.resolve(result);
            } catch (java.io.IOException e) {
                call.reject("not found");
            }
        }).start();
    }

    /** 打开 App 时验证身份的设置（存在这台手机上） */
    @PluginMethod
    public void getLockSettings(PluginCall call) {
        AppLock lock = new AppLock(getContext());
        JSObject result = lockSettings(lock);
        result.put("available", lock.available());
        call.resolve(result);
    }

    /** 从关到开时先验证一次，没通过就不改，返回原来的设置 */
    @PluginMethod
    public void setLockSettings(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        int afterSeconds = AppLock.normalize(call.getInt("afterSeconds", AppLock.DEFAULT_AFTER_SECONDS));
        AppLock lock = new AppLock(getContext());
        if (!(getActivity() instanceof MainActivity activity) || activity.lockScreen == null) {
            call.resolve(lockSettings(lock));
            return;
        }
        Runnable save = () -> {
            lock.save(enabled, afterSeconds);
            activity.lockScreen.applySecureFlag();
            call.resolve(lockSettings(lock));
        };
        if (enabled && !lock.enabled()) {
            if (!lock.available()) {
                call.resolve(lockSettings(lock));
                return;
            }
            getActivity().runOnUiThread(() -> activity.lockScreen.authenticate(ok -> {
                if (ok) {
                    save.run();
                } else {
                    call.resolve(lockSettings(lock));
                }
            }));
        } else {
            getActivity().runOnUiThread(save);
        }
    }

    private static JSObject lockSettings(AppLock lock) {
        JSObject result = new JSObject();
        result.put("enabled", lock.enabled());
        result.put("afterSeconds", lock.afterSeconds());
        return result;
    }

    /**
     * 让网页跳到站内地址（点了通知、链接打开 App、分享进来）。网页还没加载好时 Capacitor 先存着，网页一监听就收到。
     */
    void navigate(String url) {
        if (!PushData.isSitePath(url)) {
            return;
        }
        JSObject event = new JSObject();
        event.put("url", url);
        notifyListeners("navigate", event, true);
    }
}
