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
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.content.Context;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import app.chat.mobile.call.CallAudio;
import app.chat.mobile.call.CallPayload;
import app.chat.mobile.call.IncomingCall;
import app.chat.mobile.call.OngoingCallService;
import app.chat.mobile.call.live.CallLayout;
import app.chat.mobile.call.live.CallSession;
import app.chat.mobile.call.live.NativeCallActivity;
import app.chat.mobile.clip.ClipboardImage;
import app.chat.mobile.compress.CompressRules;
import app.chat.mobile.compress.VideoCompressor;
import app.chat.mobile.gallery.GalleryRules;
import app.chat.mobile.gallery.GallerySheet;
import app.chat.mobile.gallery.MediaGallery;
import app.chat.mobile.gallery.SheetRules;
import com.getcapacitor.JSArray;
import app.chat.mobile.lock.AppLock;
import app.chat.mobile.push.MessageNotifications;
import app.chat.mobile.push.PushData;
import app.chat.mobile.push.PushProviders;
import app.chat.mobile.share.ShareInbox;
import app.chat.mobile.sound.UiSounds;
import app.chat.mobile.upload.ShellUpload;
import app.chat.mobile.call.CallDecline;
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
        // 上次打开 App 时压好、没用上的视频（网页刷新了、App 被关了）
        VideoCompressor.clearLeftovers(getContext());
        // 下拉刷新的「啵」先载好，第一次松手就能响
        UiSounds.preload(getContext());
    }

    /**
     * 网页传来的整数参数。不能用 call.getLong：它只认 Java 的 Long，而 2^31 以内的数解析出来是 Integer，
     * 结果一律变成默认值（相册、分享文件的 offset 总是 0，每段都读到文件开头；上传、压缩的 size 总是 0）
     */
    static long longArg(com.getcapacitor.PluginCall call, String name, long fallback) {
        Object value = call.getData().opt(name);
        return value instanceof Number ? ((Number) value).longValue() : fallback;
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
        // 相册面板是原生画的（gallery/GallerySheet，0.5.0 起）：openGallerySheet
        result.put("gallerySheet", true);
        // 通话画面是原生画的（call/live，0.5.0 起）：openNativeCall
        result.put("nativeCall", true);
        // 0.11.0 起「拍照」「录像」打开 App 自己画的相机（camera/live），和网页的相机一样；能录视频消息
        result.put("nativeCameraUi", true);
        // 外壳自己把相册、分享进来的大文件分片传到后端（upload/ShellUpload，0.6.0 起）：uploadFile
        result.put("nativeUpload", true);
        // readGalleryFile、readSharedFile 真的按 offset 读（以前 offset 总被当成 0），在文件结尾之后读给空串（0.8.2 起）：
        // 网页有这一项才用相册面板、读到空串为止（不按相册记的大小停）。名字不叫 readToEnd：0.8.0、0.8.1 也报 readToEnd，但 offset 还是坏的
        result.put("readOffsets", true);
        // 关了提示音、免打扰里的来电用不响的渠道；openNotificationSettings（0.8.0 起）
        result.put("quietSounds", true);
        // 外壳传的大视频先在手机上压成 720p（compress/VideoCompressor，0.7.0 起）：compressVideo
        result.put("nativeCompress", true);
        // 相册面板里有「拍照」「录像」两格（0.8.1 起）：输入框旁边不再单放相机按钮
        result.put("sheetCamera", true);
        // 0.12.0 起看视频能全屏（video/VideoFullscreen）：网页这才显示全屏键
        result.put("videoFullscreen", true);
        result.put("haptics", true);
        result.put("uiSounds", true);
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
        return MediaGallery.access(getContext());
    }

    /** 正在显示的原生相册面板 */
    private GallerySheet gallerySheet;

    /**
     * 输入框「+」：弹原生的相册面板。{ room, maxFileBytes, maxVideoBytes, bigVideoTypes, lang }。
     * 面板上选好、拍好、选了文件发 gallerySheet 事件 { action: 'send', items }，关掉发 { action: 'closed' }；
     * 点了「新建」里的一种，面板关好后先发 { action: 'create', kind }（xlsx / docx / pptx），再发 closed
     */
    @PluginMethod
    public void openGallerySheet(PluginCall call) {
        if (!(getActivity() instanceof MainActivity activity)) {
            call.reject("no activity");
            return;
        }
        SheetRules.Limits limits = new SheetRules.Limits(
            call.getInt("room", 10),
            longArg(call, "maxFileBytes", 25L * 1024 * 1024),
            longArg(call, "maxVideoBytes", 100L * 1024 * 1024),
            GallerySheet.typeSet(call.getArray("bigVideoTypes"))
        );
        String lang = call.getString("lang", "zh");
        // 网页能接「看大图」（0.8.2 起的网页传 preview: true）：点格子看图、点圈选上
        boolean preview = Boolean.TRUE.equals(call.getBoolean("preview", false));
        // 网页能收视频消息（0.11.0 起的网页传 roundNotes: true）：原生相机里多一个「视频消息」模式
        boolean roundNotes = Boolean.TRUE.equals(call.getBoolean("roundNotes", false));
        // 网页能新建文件（0.14.0 起的外壳认，网页传 newFiles: true）：底下多一条「新建」
        boolean newFiles = Boolean.TRUE.equals(call.getBoolean("newFiles", false));
        activity.runOnUiThread(() -> {
            if (gallerySheet != null) {
                gallerySheet.dismissNow();
            }
            GallerySheet[] self = new GallerySheet[1];
            self[0] = new GallerySheet(activity, light, lang, limits, preview, new GallerySheet.Host() {
                @Override
                public void onSend(JSArray items, String previewId) {
                    JSObject event = new JSObject();
                    event.put("action", "send");
                    event.put("items", items);
                    if (previewId != null) {
                        event.put("preview", previewId);
                    }
                    notifyListeners("gallerySheet", event);
                }

                @Override
                public void onCreate(String kind) {
                    JSObject event = new JSObject();
                    event.put("action", "create");
                    event.put("kind", kind);
                    notifyListeners("gallerySheet", event);
                }

                @Override
                public void onClosed() {
                    if (gallerySheet == self[0]) {
                        gallerySheet = null;
                    }
                    JSObject event = new JSObject();
                    event.put("action", "closed");
                    notifyListeners("gallerySheet", event);
                }

                @Override
                public void takePhoto(android.webkit.ValueCallback<Uri[]> callback, android.webkit.ValueCallback<String> problem) {
                    activity.capture.takePhoto(callback, p -> problem.onReceiveValue(p.name()));
                }

                @Override
                public void recordVideo(android.webkit.ValueCallback<Uri[]> callback, android.webkit.ValueCallback<String> problem) {
                    activity.capture.recordVideo(callback, p -> problem.onReceiveValue(p.name()));
                }

                @Override
                public void pickFiles(android.webkit.ValueCallback<Uri[]> callback) {
                    activity.capture.pickFiles(callback);
                }

                @Override
                public boolean openLiveCamera(String mode, boolean note, GallerySheet.ShotCallback done) {
                    return activity.capture.openLiveCamera(mode, lang, note, done);
                }

                @Override
                public void openAppSettings() {
                    openSettingsPage();
                }

                @Override
                public boolean secure() {
                    return new AppLock(getContext()).enabled();
                }
            });
            gallerySheet = self[0];
            gallerySheet.setRoundNotes(roundNotes);
            gallerySheet.setNewFiles(newFiles);
            gallerySheet.show();
            call.resolve();
        });
    }

    /** 网页读选好的原文件读到哪了：{ fraction }（0–1） */
    @PluginMethod
    public void gallerySheetProgress(PluginCall call) {
        double fraction = call.getDouble("fraction", 0.0);
        getActivity().runOnUiThread(() -> {
            if (gallerySheet != null) {
                gallerySheet.setProgress(fraction);
            }
            call.resolve();
        });
    }

    /** 网页读完了就关掉面板；{ error: 'read_failed' } 是读不出来，面板回到挑选 */
    @PluginMethod
    public void gallerySheetDone(PluginCall call) {
        String error = call.getString("error");
        getActivity().runOnUiThread(() -> {
            if (gallerySheet != null) {
                gallerySheet.done(error);
            }
            call.resolve();
        });
    }

    /** 锁屏盖上来时马上收起相册面板（面板是单独的窗口，会盖在锁屏上面） */
    void closeGallerySheet() {
        if (gallerySheet != null) {
            gallerySheet.dismissNow();
        }
    }

    /** 拒绝过两次以后系统不再弹窗：打开这个 App 的系统设置页，让用户自己开 */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        openSettingsPage();
        call.resolve();
    }

    /** 打开系统里这个 App 的通知设置：换铃声、调震动（通知声音由系统的渠道决定，App 改不了） */
    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        } else {
            intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (RuntimeException e) {
            openSettingsPage();
        }
        call.resolve();
    }

    private void openSettingsPage() {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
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
        long offset = longArg(call, "offset", 0L);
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

    /**
     * 轻震一下：直接让马达震（0.13.6 起；0.13.5 用系统的触摸反馈，很多手机那个开关关着，不震）。
     * kind：press 是长按拿起、选中，ready 是下拉刷新拉够了、划过回复的门槛（轻一点）
     */
    @PluginMethod
    public void haptic(PluginCall call) {
        Vibrator vibrator = Build.VERSION.SDK_INT >= 31
            ? ((VibratorManager) getContext().getSystemService(Context.VIBRATOR_MANAGER_SERVICE)).getDefaultVibrator()
            : (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
        if (vibrator != null && vibrator.hasVibrator()) {
            VibrationEffect effect = VibrationEffect.createOneShot(HapticRules.millisFor(call.getString("kind")), VibrationEffect.DEFAULT_AMPLITUDE);
            // 安卓 13 起不写用途的短震会被当成「触摸反馈」，那个开关关着就整个丢掉（模拟器 dumpsys 里是 ignored_for_settings）：
            // 标成「媒体」的震动，跟着「媒体振动」的开关走（默认开着）
            if (Build.VERSION.SDK_INT >= 33) vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_MEDIA));
            else vibrator.vibrate(effect);
        }
        call.resolve();
    }

    /**
     * 放一个界面音（0.13.6 起）：跟着手机的铃声走，静音、振动、铃声为 0 时不响（sound/UiSounds）。
     * 返回 { played }：false 是没响（网页不再自己放，免得静音时用媒体音量响出来）
     */
    @PluginMethod
    public void playUiSound(PluginCall call) {
        JSObject result = new JSObject();
        result.put("played", UiSounds.play(getContext(), call.getString("name")));
        call.resolve(result);
    }

    /** 状态栏、底部手势条：背景跟页面底色一样，图标深浅反过来 */
    @PluginMethod
    public void appReady(PluginCall call) {
        // 网页第一屏画好了：收起启动画面（MainActivity 里等着这个）
        MainActivity.markWebReady();
        call.resolve();
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        light = "light".equals(call.getString("theme"));
        // 记下来：App 被关掉时外壳自己弹的来电界面也用网页的深浅色
        app.chat.mobile.call.IncomingCallActivity.rememberTheme(getContext(), light);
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
        // 老 WebView 上系统栏的位置是外壳留出来的边，露出来的是窗口底色。
        // 看视频全屏时（转横屏也会走到这里）保持黑的：横屏时摄像头那一条露出来的也是窗口底色；退出全屏转回竖屏时再走一次，换回主题色
        boolean videoFullscreen = getActivity() instanceof MainActivity && ((MainActivity) getActivity()).isVideoFullscreen();
        window.setBackgroundDrawable(new ColorDrawable(videoFullscreen ? Color.BLACK : light ? LIGHT_BACKGROUND : DARK_BACKGROUND));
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

    /**
     * 原生通话画面（ADR-0030，0.5.0 起）：网页拿到入场券后交过来，外壳自己连 LiveKit、画画面。
     * { callId, conversationId, kind, url, token, title, lang, people: [{ id, name, avatarUrl, dept }] }。
     * 之后的事经 nativeCall 事件告诉网页：hangUp（自己挂断）、needToken（要新入场券）、participants（房间里有谁）、connected
     */
    @PluginMethod
    public void openNativeCall(PluginCall call) {
        String callId = call.getString("callId");
        String conversationId = call.getString("conversationId");
        String url = call.getString("url");
        String token = call.getString("token");
        if (callId == null || conversationId == null || url == null || token == null) {
            call.reject("missing call info");
            return;
        }
        String origin = getBridge().getServerUrl();
        String host = Uri.parse(origin).getHost();
        CallSession.Info info = new CallSession.Info(
            callId,
            conversationId,
            "video".equals(call.getString("kind")),
            CallLayout.livekitUrlFor(url, host),
            token,
            call.getString("title", ""),
            call.getString("lang", "zh"),
            origin,
            Boolean.TRUE.equals(call.getBoolean("direct"))
        );
        java.util.Map<String, CallSession.PersonInfo> people = peopleFrom(call.getArray("people"));
        listenToNativeCall();
        getActivity().runOnUiThread(() -> {
            CallSession.start(getContext(), info, people);
            NativeCallActivity.open(getContext());
            call.resolve();
        });
    }

    /** 网页查到了更多人（名字、头像、部门）或者会话名：{ callId, people, title } */
    @PluginMethod
    public void updateNativeCall(PluginCall call) {
        String callId = call.getString("callId");
        java.util.Map<String, CallSession.PersonInfo> people = peopleFrom(call.getArray("people"));
        String title = call.getString("title");
        getActivity().runOnUiThread(() -> {
            if (callId != null) {
                CallSession.updatePeople(callId, people, title);
            }
            call.resolve();
        });
    }

    /** 网页重新 join 拿到的新入场券：{ callId, url, token } */
    @PluginMethod
    public void nativeCallToken(PluginCall call) {
        String callId = call.getString("callId");
        String url = call.getString("url");
        String token = call.getString("token");
        String host = Uri.parse(getBridge().getServerUrl()).getHost();
        getActivity().runOnUiThread(() -> {
            if (callId != null && url != null && token != null) {
                CallSession.newToken(callId, CallLayout.livekitUrlFor(url, host), token);
            }
            call.resolve();
        });
    }

    /** 回到原生通话画面（聊天顶上的「通话中」） */
    @PluginMethod
    public void showNativeCall(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (CallSession.active()) {
                NativeCallActivity.open(getContext());
            }
            call.resolve();
        });
    }

    /** 网页说这个通话没了（对方挂断、通话结束、在别的设备上接了）：{ callId } */
    @PluginMethod
    public void closeNativeCall(PluginCall call) {
        String callId = call.getString("callId");
        getActivity().runOnUiThread(() -> {
            CallSession.end(callId);
            call.resolve();
        });
    }

    private static java.util.Map<String, CallSession.PersonInfo> peopleFrom(JSArray list) {
        java.util.Map<String, CallSession.PersonInfo> people = new java.util.HashMap<>();
        if (list == null) {
            return people;
        }
        for (int i = 0; i < list.length(); i++) {
            org.json.JSONObject p = list.optJSONObject(i);
            if (p == null || p.optString("id", "").isEmpty()) {
                continue;
            }
            String avatar = p.isNull("avatarUrl") ? null : p.optString("avatarUrl", null);
            String dept = p.isNull("dept") ? null : p.optString("dept", null);
            people.put(p.optString("id"), new CallSession.PersonInfo(p.optString("name", ""), avatar, dept));
        }
        return people;
    }

    /** 原生通话的事告诉网页（nativeCall 事件）。网页没在听时 Capacitor 先存着 */
    private void listenToNativeCall() {
        CallSession.setListener(new CallSession.Listener() {
            @Override
            public void onHangUp(String callId) {
                nativeCallEvent("hangUp", callId, null);
            }

            @Override
            public void onNeedToken(String callId) {
                nativeCallEvent("needToken", callId, null);
            }

            @Override
            public void onParticipants(String callId, java.util.List<String> userIds) {
                nativeCallEvent("participants", callId, new JSArray(userIds));
            }

            @Override
            public void onConnected(String callId) {
                nativeCallEvent("connected", callId, null);
            }
        });
    }

    private void nativeCallEvent(String action, String callId, JSArray userIds) {
        JSObject event = new JSObject();
        event.put("action", action);
        event.put("callId", callId);
        if (userIds != null) {
            event.put("userIds", userIds);
        }
        notifyListeners("nativeCall", event, "hangUp".equals(action));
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

    /**
     * 外壳自己把一个文件分片传到后端：{ source: 'gallery' | 'share', id, uploadId, size } → { received }。
     * 网页先 POST /api/uploads 拿到 uploadId，这里一边从手机存储读一边 PUT，不经过网页内存；传完网页再拿 uploadId 发到会话。
     * 进度发 upload 事件 { uploadId, received }。失败 reject，code 是后端的错误码或 aborted / network / read_failed
     */
    @PluginMethod
    public void uploadFile(PluginCall call) {
        String source = call.getString("source", "");
        String id = call.getString("id");
        String uploadId = call.getString("uploadId");
        long size = longArg(call, "size", 0L);
        // 只往外壳打开的网站传，地址不由网页给
        String baseUrl = getBridge().getServerUrl();
        android.content.Context context = getContext();
        ShellUpload.Source from;
        if ("gallery".equals(source)) {
            from = offset -> MediaGallery.open(context, id, offset);
        } else if ("share".equals(source)) {
            from = offset -> ShareInbox.open(context, id, offset);
        } else if ("compressed".equals(source)) {
            // 外壳压好的视频（compressVideo）
            from = offset -> VideoCompressor.open(context, id, offset);
        } else {
            call.reject("bad source", "bad_upload");
            return;
        }
        ShellUpload.Auth auth = new ShellUpload.Auth() {
            @Override
            public String cookies() {
                return android.webkit.CookieManager.getInstance().getCookie(baseUrl);
            }

            @Override
            public String csrfToken() {
                return CallDecline.csrfFromCookies(cookies());
            }
        };
        new Thread(() -> {
            try {
                long received = ShellUpload.run(baseUrl, uploadId, size, from, auth, bytes -> {
                    JSObject event = new JSObject();
                    event.put("uploadId", uploadId);
                    event.put("received", bytes);
                    notifyListeners("upload", event);
                }, Thread::sleep);
                JSObject result = new JSObject();
                result.put("received", received);
                call.resolve(result);
            } catch (ShellUpload.Failure e) {
                call.reject(e.code, e.code);
            }
        }, "shell-upload").start();
    }

    /** 不传了（网页那边删了这个附件）：{ uploadId } */
    @PluginMethod
    public void cancelUpload(PluginCall call) {
        ShellUpload.cancel(call.getString("uploadId"));
        call.resolve();
    }

    /**
     * 上传前先在手机上压大视频（0.7.0 起，规矩和网页 chat/videoCompress.ts 一样，见 compress/CompressRules）：
     * { source: 'gallery' | 'share', id, job, name, type, size } → 压好了 { compressed: true, source: 'compressed', id, name, size, type }，
     * 再用 uploadFile 按这个 source、id 传；不压、压不了、不划算、太慢、停掉了都是 { compressed: false }，网页照原文件传。
     * 进度发 compress 事件 { job, fraction }（0–1）；job 由网页给，cancelCompress 用它停
     */
    @PluginMethod
    public void compressVideo(PluginCall call) {
        String source = call.getString("source", "");
        String id = call.getString("id");
        String job = call.getString("job");
        String name = call.getString("name", "");
        String type = call.getString("type", "");
        long size = longArg(call, "size", 0L);
        android.content.Context context = getContext();
        Uri uri = null;
        if ("gallery".equals(source)) {
            try {
                uri = MediaGallery.sourceOf(id);
            } catch (java.io.IOException e) {
                uri = null;
            }
        } else if ("share".equals(source)) {
            uri = ShareInbox.uri(context, id);
        }
        if (uri == null || job == null || !CompressRules.worthTrying(type, size)) {
            call.resolve(notCompressed());
            return;
        }
        VideoCompressor.compress(context, job, uri, size, fraction -> {
            JSObject event = new JSObject();
            event.put("job", job);
            event.put("fraction", fraction);
            notifyListeners("compress", event);
        }, done -> {
            if (done == null) {
                call.resolve(notCompressed());
                return;
            }
            JSObject result = new JSObject();
            result.put("compressed", true);
            result.put("source", "compressed");
            result.put("id", done.id);
            result.put("name", CompressRules.mp4Name(name));
            result.put("size", done.size);
            result.put("type", "video/mp4");
            call.resolve(result);
        });
    }

    private static JSObject notCompressed() {
        JSObject result = new JSObject();
        result.put("compressed", false);
        return result;
    }

    /** 不压了（网页删了附件、退出登录）：{ job }。compressVideo 以 { compressed: false } 结束 */
    @PluginMethod
    public void cancelCompress(PluginCall call) {
        VideoCompressor.cancel(call.getString("job"));
        call.resolve();
    }

    /** 压好的视频用不上了（发出去了、删了附件）：{ id }，删掉缓存里的文件 */
    @PluginMethod
    public void discardCompressed(PluginCall call) {
        String id = call.getString("id");
        android.content.Context context = getContext();
        new Thread(() -> {
            VideoCompressor.discard(context, id);
            call.resolve();
        }).start();
    }

    /** 别的 App 分享进来的东西：取一次就清空。文件已经复制到缓存，用 readSharedFile 一段一段读 */
    @PluginMethod
    public void takeSharedItems(PluginCall call) {
        // maxBytes：新网页让外壳自己上传大文件，给 2 GB；旧网页不给，用以前的上限
        long given = longArg(call, "maxBytes", 0L);
        new Thread(() -> call.resolve(ShareInbox.take(getContext(), given))).start();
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
        long offset = longArg(call, "offset", 0L);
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

    /** 剪贴板里有没有图片（只看说明，不读内容，安卓 12 起不会弹「已粘贴」）：{ image, stamp } */
    @PluginMethod
    public void clipboardImage(PluginCall call) {
        call.resolve(ClipboardImage.peek(getContext()));
    }

    /** 用户点了「粘贴图片」：读剪贴板里的图片复制到缓存，{ found, id, name, type, size }，再用 readClipboardFile 按段读 */
    @PluginMethod
    public void takeClipboardImage(PluginCall call) {
        new Thread(() -> call.resolve(ClipboardImage.take(getContext()))).start();
    }

    /** 读 takeClipboardImage 复制好的图片的一段：{ id, offset, length } → { base64 }，读到头 base64 是空串 */
    @PluginMethod
    public void readClipboardFile(PluginCall call) {
        String id = call.getString("id");
        long offset = longArg(call, "offset", 0L);
        int length = call.getInt("length", ClipboardImage.MAX_CHUNK);
        new Thread(() -> {
            try {
                JSObject result = new JSObject();
                result.put("base64", ClipboardImage.read(getContext(), id, offset, length));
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
