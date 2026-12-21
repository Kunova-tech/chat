package app.chat.mobile.download;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.core.content.ContextCompat;
import app.chat.mobile.R;

/**
 * 网页里点「下载」（图片查看器的下载、消息菜单的「下载」「全部下载」、文件卡片）：
 * WebView 自己不会存文件，没有这个时点了什么都不发生。交给系统的 DownloadManager，带上登录的 Cookie，
 * 进度和「下载完成」显示在通知栏；图片存进相册（Pictures/Chat），视频存进 Movies/Chat，别的存进「下载」。
 * 安卓 9 及以前存到公共文件夹要存储权限，第一次下载时问
 */
public final class WebDownloads implements DownloadListener {

    private static final String TAG = "ChatDownloads";

    private final Activity activity;
    private final ActivityResultLauncher<String> askStorage;
    /** 等存储权限时先记着要下的那个 */
    private Pending pending;

    private static final class Pending {
        final String url;
        final String userAgent;
        final String contentDisposition;
        final String mimeType;

        Pending(String url, String userAgent, String contentDisposition, String mimeType) {
            this.url = url;
            this.userAgent = userAgent;
            this.contentDisposition = contentDisposition;
            this.mimeType = mimeType;
        }
    }

    /** askStorage 由 Activity 在 onCreate 里登记（只在安卓 9 及以前用），结果交给 onStorageAnswer */
    public WebDownloads(Activity activity, ActivityResultLauncher<String> askStorage) {
        this.activity = activity;
        this.askStorage = askStorage;
    }

    @Override
    public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
        if (!DownloadRules.canDownload(url)) {
            Toast.makeText(activity, R.string.download_failed, Toast.LENGTH_SHORT).show();
            return;
        }
        if (needsStoragePermission()) {
            pending = new Pending(url, userAgent, contentDisposition, mimeType);
            askStorage.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            return;
        }
        start(url, userAgent, contentDisposition, mimeType);
    }

    public void onStorageAnswer(boolean granted) {
        Pending p = pending;
        pending = null;
        if (p == null) return;
        if (!granted) {
            Toast.makeText(activity, R.string.download_no_permission, Toast.LENGTH_LONG).show();
            return;
        }
        start(p.url, p.userAgent, p.contentDisposition, p.mimeType);
    }

    private boolean needsStoragePermission() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
            && ContextCompat.checkSelfPermission(activity, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED;
    }

    private void start(String url, String userAgent, String contentDisposition, String mimeType) {
        String name = DownloadRules.fileName(contentDisposition);
        if (name == null) name = URLUtil.guessFileName(url, contentDisposition, mimeType);
        DownloadRules.Folder folder = DownloadRules.folder(mimeType, name);
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            // 文件接口要登录：WebView 的 Cookie（含 HttpOnly 的会话）照样带上；只会是这个网址自己的 Cookie
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) request.addRequestHeader("Cookie", cookies);
            if (userAgent != null) request.addRequestHeader("User-Agent", userAgent);
            if (mimeType != null && !mimeType.isEmpty()) request.setMimeType(mimeType);
            request.setTitle(name);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(directory(folder), DownloadRules.SUBFOLDER + "/" + name);
            DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
            manager.enqueue(request);
            Toast.makeText(activity, folder == DownloadRules.Folder.DOWNLOADS ? R.string.download_started : R.string.download_started_gallery,
                Toast.LENGTH_SHORT).show();
        } catch (RuntimeException e) {
            // 不写文件名、网址到日志（可能是聊天里的内容）
            Log.w(TAG, "download failed: " + e.getClass().getSimpleName());
            Toast.makeText(activity, R.string.download_failed, Toast.LENGTH_SHORT).show();
        }
    }

    private static String directory(DownloadRules.Folder folder) {
        switch (folder) {
            case PICTURES:
                return Environment.DIRECTORY_PICTURES;
            case MOVIES:
                return Environment.DIRECTORY_MOVIES;
            default:
                return Environment.DIRECTORY_DOWNLOADS;
        }
    }
}
