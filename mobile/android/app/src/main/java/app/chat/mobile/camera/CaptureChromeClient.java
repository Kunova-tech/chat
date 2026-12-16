package app.chat.mobile.camera;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import app.chat.mobile.R;
import app.chat.mobile.camera.live.CameraRules;
import app.chat.mobile.camera.live.NativeCameraActivity;
import app.chat.mobile.gallery.GallerySheet;
import app.chat.mobile.lock.LockScreen;
import app.chat.mobile.video.VideoFullscreen;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.TimeZone;

/**
 * 网页里的「拍照 / 录像」（&lt;input type=file accept="image/*" capture&gt;）用系统相机：
 * 先在相册 DCIM/Chat 里建好条目，让相机直接写进去（EXTRA_OUTPUT），拍好的原图、原视频一直留在相册里，
 * 再把这个文件交给网页当附件。「从相册选」（只要图片 / 视频、不带 capture）开系统的照片选择器。
 * 别的情况（选文件、安卓 9 以下拍照）照旧交给 Capacitor。
 *
 * 不用 Capacitor 自带的做法：它在安卓 11 起查不到相机（resolveActivity 要 &lt;queries&gt;），录像时相机不给 getData() 会崩，
 * 录的视频也不在相册里。
 */
public class CaptureChromeClient extends BridgeWebChromeClient {

    private static final String PREFS = "camera_capture";
    /** 正在拍的那个相册条目：App 被杀了、相机没回来时，下次启动把空条目删掉 */
    private static final String KEY_PENDING = "pending";
    /** 原生面板里要过相机权限：之后系统不再弹窗（拒绝过两次）时，就知道只能去设置里开 */
    private static final String KEY_ASKED = "asked";

    /** 原生相册面板的「拍照 / 录像」为什么没打开相机（网页里点的照旧弹提示） */
    public enum Problem {
        /** 刚才没给相机权限 */
        PERMISSION,
        /** 拒绝过、系统不再问：只能去设置里开 */
        BLOCKED,
        /** 手机的相机打不开、相册写不进去 */
        UNAVAILABLE
    }

    /** 等相机回来的那一次 */
    private static final class Pending {
        final ValueCallback<Uri[]> callback;
        final Uri uri;

        Pending(ValueCallback<Uri[]> callback, Uri uri) {
            this.callback = callback;
            this.uri = uri;
        }
    }

    /** 等用户给相机权限的那一次 */
    private static final class Waiting {
        final CaptureRequest.Kind kind;
        final ValueCallback<Uri[]> callback;
        final WebView webView;
        final FileChooserParams params;
        final ValueCallback<Problem> problem;

        Waiting(CaptureRequest.Kind kind, ValueCallback<Uri[]> callback, WebView webView, FileChooserParams params,
            ValueCallback<Problem> problem) {
            this.kind = kind;
            this.callback = callback;
            this.webView = webView;
            this.params = params;
            this.problem = problem;
        }
    }

    private final Bridge bridge;
    private final ActivityResultLauncher<String> permissionLauncher;
    private final ActivityResultLauncher<Intent> cameraLauncher;
    private final ActivityResultLauncher<PickVisualMediaRequest> pickOne;
    private final ActivityResultLauncher<PickVisualMediaRequest> pickMany;
    /** 原生相册面板的「文件」：系统的选文件界面，可以多选 */
    private final ActivityResultLauncher<String[]> pickDocuments;
    /** App 自己的相机（camera/live/NativeCameraActivity，0.11.0 起） */
    private final ActivityResultLauncher<Intent> liveLauncher;
    private GallerySheet.ShotCallback liveDone;
    private ValueCallback<Uri[]> pickingDocuments;
    private Waiting waiting;
    private Pending pending;
    /** 等照片选择器回来的那一次 */
    private ValueCallback<Uri[]> picking;

    /** 要在 Activity.onCreate 里建（registerForActivityResult 只能在 onStart 之前调） */
    /** 网页里的视频全屏（它也是 WebView 的 WebChromeClient 管的，只能挂在这一个上面） */
    private VideoFullscreen fullscreen;

    public void setFullscreen(VideoFullscreen fullscreen) {
        this.fullscreen = fullscreen;
    }

    /** Capacitor 自带的做法一请求就退回去：交给 VideoFullscreen 接住 */
    @Override
    public void onShowCustomView(View view, CustomViewCallback callback) {
        if (fullscreen == null) {
            super.onShowCustomView(view, callback);
            return;
        }
        fullscreen.show(view, callback);
    }

    @Override
    public void onHideCustomView() {
        if (fullscreen == null) {
            super.onHideCustomView();
            return;
        }
        fullscreen.hide();
    }

    public CaptureChromeClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        permissionLauncher = bridge.registerForActivityResult(new ActivityResultContracts.RequestPermission(), this::afterPermission);
        cameraLauncher = bridge.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), this::afterCamera);
        pickOne = bridge.registerForActivityResult(new PickVisualMedia(), uri -> afterPick(uri == null ? null : new Uri[] { uri }));
        pickMany = bridge.registerForActivityResult(
            new ActivityResultContracts.PickMultipleVisualMedia(CaptureRequest.GALLERY_MAX_ITEMS),
            uris -> afterPick(uris == null || uris.isEmpty() ? null : uris.toArray(new Uri[0])));
        pickDocuments = bridge.registerForActivityResult(new ActivityResultContracts.OpenMultipleDocuments(), uris -> {
            ValueCallback<Uri[]> callback = pickingDocuments;
            pickingDocuments = null;
            if (callback != null) {
                callback.onReceiveValue(uris == null || uris.isEmpty() ? null : uris.toArray(new Uri[0]));
            }
        });
        liveLauncher = bridge.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            GallerySheet.ShotCallback done = liveDone;
            liveDone = null;
            Intent data = result.getData();
            if (done == null || result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
                return;
            }
            done.onShot(data.getData(), data.getBooleanExtra(NativeCameraActivity.EXTRA_ROUND, false),
                data.getLongExtra(NativeCameraActivity.EXTRA_DURATION, 0));
        });
        Context context = bridge.getContext().getApplicationContext();
        new Thread(() -> cleanUpOrphan(context)).start();
    }

    /**
     * 打开 App 自己的相机（0.11.0 起）。存相册要安卓 10 起的 MediaStore，更早的返回 false，改用系统相机。
     * 权限由相机自己要（拒绝了在相机里写原因、带「去设置」）
     */
    public boolean openLiveCamera(String mode, String lang, boolean note, GallerySheet.ShotCallback done) {
        Activity activity = bridge.getActivity();
        if (Build.VERSION.SDK_INT < CaptureRequest.MIN_SDK || activity == null) {
            return false;
        }
        CameraRules.Mode m = "VIDEO".equals(mode) ? CameraRules.Mode.VIDEO : "NOTE".equals(mode) ? CameraRules.Mode.NOTE : CameraRules.Mode.PHOTO;
        liveDone = done;
        // 拍、录的时候 App 在后台：回来不算离开（录像最长 2 分钟，按录像算）
        LockScreen.openingOwnScreen(true);
        liveLauncher.launch(NativeCameraActivity.Companion.intent(activity, m, lang, note));
        return true;
    }

    @Override
    public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
        CaptureRequest.Gallery gallery = CaptureRequest.gallery(params.getAcceptTypes(), params.isCaptureEnabled());
        if (gallery != CaptureRequest.Gallery.NONE && pickFromGallery(gallery, callback, params)) {
            return true;
        }
        CaptureRequest.Kind kind = CaptureRequest.decide(params.getAcceptTypes(), params.isCaptureEnabled(), Build.VERSION.SDK_INT);
        if (kind == CaptureRequest.Kind.DEFAULT) {
            // 选文件也是跳到别的界面：回来时不算去了后台
            LockScreen.openingOwnScreen();
            return super.onShowFileChooser(webView, callback, params);
        }
        if (ContextCompat.checkSelfPermission(bridge.getContext(), Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            launch(kind, callback, webView, params, null);
        } else {
            // 清单里写了相机权限，没给就开不了系统相机（会抛 SecurityException），先要
            cancel(waiting == null ? null : waiting.callback);
            waiting = new Waiting(kind, callback, webView, params, null);
            permissionLauncher.launch(Manifest.permission.CAMERA);
        }
        return true;
    }

    /**
     * 原生相册面板的「拍照」格：和网页里点拍照一样开系统相机，存进相册 DCIM/Chat。没拍、开不了时给 null；
     * 开不了时另外经 problem 说原因（面板写出来，不然看着像点了没反应）
     */
    public void takePhoto(ValueCallback<Uri[]> callback, ValueCallback<Problem> problem) {
        capture(CaptureRequest.Kind.PHOTO, callback, problem);
    }

    /** 原生相册面板的「录像」格（0.8.1 起，输入框旁边不再单放相机按钮）：系统相机录像，存进相册 DCIM/Chat */
    public void recordVideo(ValueCallback<Uri[]> callback, ValueCallback<Problem> problem) {
        capture(CaptureRequest.Kind.VIDEO, callback, problem);
    }

    private void capture(CaptureRequest.Kind kind, ValueCallback<Uri[]> callback, ValueCallback<Problem> problem) {
        if (Build.VERSION.SDK_INT < CaptureRequest.MIN_SDK) {
            callback.onReceiveValue(null);
            problem.onReceiveValue(Problem.UNAVAILABLE);
            return;
        }
        Context context = bridge.getContext();
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            launch(kind, callback, null, null, problem);
            return;
        }
        // 问过、又不该再解释（拒绝过两次或选了「不再询问」）：系统不会再弹窗，申请会马上被拒，只能去设置里开
        Activity activity = bridge.getActivity();
        boolean asked = prefs(context).getBoolean(KEY_ASKED, false);
        if (asked && activity != null && !ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.CAMERA)) {
            callback.onReceiveValue(null);
            problem.onReceiveValue(Problem.BLOCKED);
            return;
        }
        prefs(context).edit().putBoolean(KEY_ASKED, true).apply();
        cancel(waiting == null ? null : waiting.callback);
        waiting = new Waiting(kind, callback, null, null, problem);
        permissionLauncher.launch(Manifest.permission.CAMERA);
    }

    /** 原生相册面板的「文件」：系统的选文件界面（可以多选）。没选时给 null */
    public void pickFiles(ValueCallback<Uri[]> callback) {
        cancel(pickingDocuments);
        pickingDocuments = callback;
        LockScreen.openingOwnScreen();
        try {
            pickDocuments.launch(new String[] { "*/*" });
        } catch (ActivityNotFoundException | SecurityException e) {
            pickingDocuments = null;
            callback.onReceiveValue(null);
        }
    }

    /** 开照片选择器（安卓 11 以下 androidx 自己退回系统的选文件界面）。开不了返回 false，交给 Capacitor */
    private boolean pickFromGallery(CaptureRequest.Gallery gallery, ValueCallback<Uri[]> callback, FileChooserParams params) {
        PickVisualMedia.VisualMediaType type = gallery == CaptureRequest.Gallery.IMAGES
            ? PickVisualMedia.ImageOnly.INSTANCE
            : gallery == CaptureRequest.Gallery.VIDEOS ? PickVisualMedia.VideoOnly.INSTANCE : PickVisualMedia.ImageAndVideo.INSTANCE;
        PickVisualMediaRequest request = new PickVisualMediaRequest.Builder().setMediaType(type).build();
        // 上一次还没回来（不该发生）：先结束它，网页那边的选择框才能再开
        cancel(picking);
        picking = callback;
        LockScreen.openingOwnScreen();
        try {
            (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE ? pickMany : pickOne).launch(request);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            picking = null;
            return false;
        }
    }

    private void afterPick(Uri[] uris) {
        ValueCallback<Uri[]> callback = picking;
        picking = null;
        if (callback != null) {
            callback.onReceiveValue(uris);
        }
    }

    private void afterPermission(Boolean granted) {
        Waiting w = waiting;
        waiting = null;
        if (w == null) {
            return;
        }
        if (Boolean.TRUE.equals(granted)) {
            launch(w.kind, w.callback, w.webView, w.params, w.problem);
        } else if (w.problem != null) {
            // 原生面板里点的：面板自己写原因（Toast 在面板下面不显眼）
            w.callback.onReceiveValue(null);
            Activity activity = bridge.getActivity();
            boolean blocked = activity != null && !ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.CAMERA);
            w.problem.onReceiveValue(blocked ? Problem.BLOCKED : Problem.PERMISSION);
        } else {
            Toast.makeText(bridge.getContext(), R.string.camera_no_permission, Toast.LENGTH_LONG).show();
            w.callback.onReceiveValue(null);
        }
    }

    private void launch(CaptureRequest.Kind kind, ValueCallback<Uri[]> callback, WebView webView, FileChooserParams params,
        ValueCallback<Problem> problem) {
        Context context = bridge.getContext();
        if (pending != null) {
            // 上一次还没回来（不该发生）：先结束它，网页那边的选择框才能再开
            cancel(pending.callback);
            pending = null;
        }
        Uri uri = createEntry(context, kind);
        if (uri == null) {
            // 相册写不进去（存储满了之类）：退回原来的做法
            fallback(webView, callback, params, problem);
            return;
        }
        Intent intent = new Intent(kind == CaptureRequest.Kind.VIDEO ? MediaStore.ACTION_VIDEO_CAPTURE : MediaStore.ACTION_IMAGE_CAPTURE);
        intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (kind == CaptureRequest.Kind.VIDEO) {
            intent.putExtra(MediaStore.EXTRA_DURATION_LIMIT, CaptureRequest.VIDEO_DURATION_LIMIT_SECONDS);
            intent.putExtra(MediaStore.EXTRA_SIZE_LIMIT, CaptureRequest.VIDEO_SIZE_LIMIT);
            intent.putExtra(MediaStore.EXTRA_VIDEO_QUALITY, 1);
        }
        remember(context, uri);
        pending = new Pending(callback, uri);
        LockScreen.openingOwnScreen(kind == CaptureRequest.Kind.VIDEO);
        try {
            // 不先 resolveActivity：安卓 11 起不写 <queries> 查不到相机，直接开、开不了再退回
            cameraLauncher.launch(intent);
        } catch (ActivityNotFoundException | SecurityException e) {
            pending = null;
            delete(context, uri);
            forget(context);
            fallback(webView, callback, params, problem);
        }
    }

    /** 系统相机开不了：网页里点的交给 Capacitor 选文件；原生面板里点的（没有 webView）告诉它没拍成 */
    private void fallback(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params, ValueCallback<Problem> problem) {
        if (webView == null || params == null) {
            callback.onReceiveValue(null);
            if (problem != null) {
                problem.onReceiveValue(Problem.UNAVAILABLE);
            }
            return;
        }
        LockScreen.openingOwnScreen();
        super.onShowFileChooser(webView, callback, params);
    }

    private void afterCamera(ActivityResult result) {
        Context context = bridge.getContext().getApplicationContext();
        Pending p = pending;
        pending = null;
        boolean ok = result.getResultCode() == Activity.RESULT_OK;
        Intent data = result.getData();
        Uri returned = data == null ? null : data.getData();
        if (p == null) {
            // Activity 在拍的时候被系统回收了：网页已经重新加载，没有等着的选择框。拍好的留在相册里，空的删掉
            new Thread(() -> cleanUpOrphan(context)).start();
            return;
        }
        new Thread(() -> {
            long size = sizeOf(context, p.uri);
            Uri[] files = null;
            if (CaptureRequest.send(ok, size)) {
                files = new Uri[] { p.uri };
            } else if (CaptureRequest.discard(size)) {
                delete(context, p.uri);
                // 少数相机不管 EXTRA_OUTPUT、自己存好再把地址给回来：拍好了就用它（Capacitor 在这里会因为 getData() 是 null 崩）
                if (ok && returned != null && ContentResolver.SCHEME_CONTENT.equals(returned.getScheme()) && sizeOf(context, returned) > 0) {
                    files = new Uri[] { returned };
                }
            }
            forget(context);
            Uri[] picked = files;
            bridge.executeOnMainThread(() -> p.callback.onReceiveValue(picked));
        }).start();
    }

    private static void cancel(ValueCallback<Uri[]> callback) {
        if (callback != null) {
            callback.onReceiveValue(null);
        }
    }

    /** 在相册 DCIM/Chat 里建一个空条目给相机写。安卓 10 起不用存储权限 */
    private static Uri createEntry(Context context, CaptureRequest.Kind kind) {
        if (Build.VERSION.SDK_INT < CaptureRequest.MIN_SDK) {
            return null;
        }
        boolean video = kind == CaptureRequest.Kind.VIDEO;
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, CaptureRequest.fileName(kind, System.currentTimeMillis(), TimeZone.getDefault()));
        values.put(MediaStore.MediaColumns.MIME_TYPE, CaptureRequest.mimeType(kind));
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, CaptureRequest.RELATIVE_PATH);
        Uri collection = video
            ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
        try {
            return context.getContentResolver().insert(collection, values);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** 文件实际多大（相机写完以后 MediaStore 的 SIZE 列不一定马上更新，直接量） */
    private static long sizeOf(Context context, Uri uri) {
        try (ParcelFileDescriptor fd = context.getContentResolver().openFileDescriptor(uri, "r")) {
            return fd == null ? 0 : fd.getStatSize();
        } catch (Exception e) {
            return 0;
        }
    }

    private static void delete(Context context, Uri uri) {
        try {
            context.getContentResolver().delete(uri, null, null);
        } catch (RuntimeException e) {
            // 删不掉也不要紧：最多相册里留一个空文件
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static void remember(Context context, Uri uri) {
        prefs(context).edit().putString(KEY_PENDING, uri.toString()).apply();
    }

    private static void forget(Context context) {
        prefs(context).edit().remove(KEY_PENDING).apply();
    }

    /** 上次拍的时候 App 被杀了：相机没写进东西的空条目删掉，有内容的留在相册里 */
    private static void cleanUpOrphan(Context context) {
        String saved = prefs(context).getString(KEY_PENDING, null);
        if (saved == null) {
            return;
        }
        Uri uri = Uri.parse(saved);
        if (CaptureRequest.discard(sizeOf(context, uri))) {
            delete(context, uri);
        }
        forget(context);
    }
}
