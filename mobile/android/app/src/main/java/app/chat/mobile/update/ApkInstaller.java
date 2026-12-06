package app.chat.mobile.update;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 下载新版安装包到 App 自己的缓存目录（cache/update/），边下边算 sha256，和清单里的对不上就删掉、报失败。
 * 安装交给系统的安装界面；Android 8 起要用户允许 Chat「安装未知应用」，没允许时先带去系统设置。
 */
public final class ApkInstaller {

    public interface Progress {
        void percent(int value);
    }

    public interface Listener {
        void progress(int percent);

        void done(File apk);

        void failed();
    }

    static final String MIME = "application/vnd.android.package-archive";
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 30_000;

    private final Context context;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AtomicBoolean cancelled = new AtomicBoolean();

    public ApkInstaller(Context context) {
        this.context = context.getApplicationContext();
    }

    /** 在后台下载；回调都在主线程。取消了不回调 */
    public void download(UpdateManifest manifest, Listener listener) {
        cancelled.set(false);
        executor.execute(() -> {
            File dir = new File(context.getCacheDir(), "update");
            deleteChildren(dir);
            if (!dir.isDirectory() && !dir.mkdirs()) {
                main.post(listener::failed);
                return;
            }
            File part = new File(dir, "Chat.apk.part");
            File apk = new File(dir, "Chat-" + manifest.versionCode + ".apk");
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(manifest.url).openConnection();
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(READ_TIMEOUT_MS);
                if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                    throw new IOException("HTTP " + conn.getResponseCode());
                }
                String hash;
                try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                    hash = copyAndHash(in, out, conn.getContentLengthLong(), p -> main.post(() -> {
                        if (!cancelled.get()) {
                            listener.progress(p);
                        }
                    }), cancelled);
                }
                if (!hash.equals(manifest.sha256) || !part.renameTo(apk)) {
                    // 安装包不完整或者被换过：不能装
                    throw new IOException("sha256 mismatch");
                }
                main.post(() -> {
                    if (!cancelled.get()) {
                        listener.done(apk);
                    }
                });
            } catch (IOException e) {
                deleteChildren(dir);
                if (!cancelled.get()) {
                    main.post(listener::failed);
                }
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    public void cancel() {
        cancelled.set(true);
    }

    /**
     * 拷贝并算 sha256（小写十六进制）。total 不知道（小于等于 0）时不报进度；进度只在整数百分比变了时报。
     * 取消了抛 IOException。
     */
    static String copyAndHash(InputStream in, OutputStream out, long total, Progress progress, AtomicBoolean cancelled)
        throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
        byte[] buffer = new byte[64 * 1024];
        long copied = 0;
        int last = -1;
        int n;
        while ((n = in.read(buffer)) != -1) {
            if (cancelled.get()) {
                throw new IOException("cancelled");
            }
            out.write(buffer, 0, n);
            digest.update(buffer, 0, n);
            copied += n;
            if (total > 0) {
                int percent = (int) Math.min(100, copied * 100 / total);
                if (percent != last) {
                    last = percent;
                    progress.percent(percent);
                }
            }
        }
        if (cancelled.get()) {
            throw new IOException("cancelled");
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) {
            hex.append(String.format(Locale.ROOT, "%02x", b));
        }
        return hex.toString();
    }

    /** 能不能直接弹系统的安装界面（Android 8 起要用户允许 Chat 安装未知应用） */
    public static boolean canInstall(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.getPackageManager().canRequestPackageInstalls();
    }

    /** 系统设置里 Chat 的「安装未知应用」开关 */
    public static Intent permissionSettings(Context context) {
        return new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.getPackageName()));
    }

    /** 弹系统的安装界面（「要更新这个应用吗？」） */
    public static void install(Activity activity, File apk) {
        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(intent);
    }

    private static void deleteChildren(File dir) {
        File[] files = dir.listFiles();
        if (files == null) {
            return;
        }
        for (File f : files) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }
}
