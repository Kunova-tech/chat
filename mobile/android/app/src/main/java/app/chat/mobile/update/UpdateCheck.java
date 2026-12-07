package app.chat.mobile.update;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.fragment.app.FragmentActivity;
import app.chat.mobile.BuildConfig;
import app.chat.mobile.R;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * 检查更新：打开 App 时、在后台待了 4 小时以上回来时读网站上的 /android/latest.json。
 * 可以更新：弹「有新版本」（更新 / 稍后；点了稍后，到下次打开 App 前不再问）。
 * 必须更新（低于 minVersionCode）：盖住整个 App，只有「更新」。清单拿不到或者坏了就什么也不做。
 */
public final class UpdateCheck {

    static final long RECHECK_AFTER_MS = 4 * 60 * 60 * 1000L;
    private static final int MAX_MANIFEST_BYTES = 16 * 1024;
    private static final int NIGHT = Color.parseColor("#0c1628");
    private static final int ACCENT = Color.parseColor("#7f85f5");

    // 跟着进程走（Activity 被系统重建、按返回键关掉再打开都不算重新打开）
    /** 这个进程里检查过 */
    private static boolean checked = false;
    /** 切到后台的时间（开机以来的毫秒数），0 是没去过后台 */
    private static long backgroundedAt = 0;
    /** 点过「稍后」 */
    private static boolean postponed = false;
    /** 必须更新时的清单：新的 Activity 也要挡住 */
    private static UpdateManifest required = null;

    private final FragmentActivity activity;
    private final String origin;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ApkInstaller installer;
    private View blocker;
    private AlertDialog dialog;
    private boolean downloading = false;
    /** 下好了，等用户在系统设置里允许安装后回来 */
    private File waitingForPermission;

    private final OnBackPressedCallback back = new OnBackPressedCallback(false) {
        @Override
        public void handleOnBackPressed() {
            // 必须更新时按返回：把 App 放到后台，不露出下面的聊天
            activity.moveTaskToBack(true);
        }
    };

    /** @param serverUrl 外壳打开的网站（Bridge.getServerUrl()），清单在它的 /android/latest.json */
    public UpdateCheck(FragmentActivity activity, String serverUrl) {
        this.activity = activity;
        this.origin = originOf(serverUrl);
        this.installer = new ApkInstaller(activity);
        activity.getOnBackPressedDispatcher().addCallback(activity, back);
    }

    /** Activity.onStart */
    public void onStart() {
        if (waitingForPermission != null && ApkInstaller.canInstall(activity)) {
            // 从系统设置回来，允许了：接着装
            File apk = waitingForPermission;
            waitingForPermission = null;
            install(apk);
        }
        if (required != null) {
            showBlocker(required);
        }
        long now = SystemClock.elapsedRealtime();
        boolean due = !checked || required != null || (backgroundedAt > 0 && now - backgroundedAt >= RECHECK_AFTER_MS);
        backgroundedAt = 0;
        if (due && origin != null && !downloading) {
            checked = true;
            check();
        }
    }

    /** Activity.onStop */
    public void onStop() {
        backgroundedAt = SystemClock.elapsedRealtime();
    }

    /**
     * 网页「更多」里点「检查更新」：马上读清单，有新版本就弹窗（点过「稍后」也再问）。
     * 结果（主线程）：latest / available / required / failed，正在下载时是 busy
     */
    public void checkNow(Consumer<String> result) {
        if (origin == null) {
            result.accept("failed");
            return;
        }
        if (downloading) {
            result.accept("busy");
            return;
        }
        checked = true;
        String url = origin + "/android/latest.json";
        executor.execute(() -> {
            UpdateManifest manifest = UpdateManifest.parse(fetch(url), origin);
            main.post(() -> {
                if (manifest != null) {
                    postponed = false;
                    apply(manifest);
                }
                result.accept(UpdateDecision.outcome(BuildConfig.VERSION_CODE, manifest));
            });
        });
    }

    private void check() {
        String url = origin + "/android/latest.json";
        executor.execute(() -> {
            UpdateManifest manifest = UpdateManifest.parse(fetch(url), origin);
            main.post(() -> apply(manifest));
        });
    }

    private void apply(UpdateManifest manifest) {
        if (activity.isFinishing() || activity.isDestroyed() || downloading) {
            return;
        }
        switch (UpdateDecision.decide(BuildConfig.VERSION_CODE, manifest)) {
            case REQUIRED:
                required = manifest;
                dismissDialog();
                showBlocker(manifest);
                break;
            case OPTIONAL:
                required = null;
                removeBlocker();
                if (!postponed && dialog == null) {
                    askOptional(manifest);
                }
                break;
            default:
                required = null;
                removeBlocker();
        }
    }

    private void askOptional(UpdateManifest manifest) {
        dialog = new AlertDialog.Builder(activity)
            .setTitle(R.string.update_title)
            .setMessage(activity.getString(R.string.update_message, manifest.version))
            .setPositiveButton(R.string.update_now, (d, w) -> {
                dialog = null;
                download(manifest);
            })
            .setNegativeButton(R.string.update_later, (d, w) -> {
                dialog = null;
                postponed = true;
            })
            .setOnCancelListener(d -> {
                dialog = null;
                postponed = true;
            })
            .show();
    }

    private void download(UpdateManifest manifest) {
        downloading = true;
        ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        bar.setIndeterminate(true);
        bar.setMax(100);
        FrameLayout wrap = new FrameLayout(activity);
        int pad = dp(24);
        wrap.setPadding(pad, dp(8), pad, 0);
        wrap.addView(bar);
        dialog = new AlertDialog.Builder(activity)
            .setTitle(R.string.update_downloading)
            .setView(wrap)
            .setCancelable(false)
            .setNegativeButton(R.string.update_cancel, (d, w) -> {
                dialog = null;
                downloading = false;
                installer.cancel();
            })
            .show();
        installer.download(manifest, new ApkInstaller.Listener() {
            @Override
            public void progress(int percent) {
                bar.setIndeterminate(false);
                bar.setProgress(percent);
            }

            @Override
            public void done(File apk) {
                downloading = false;
                dismissDialog();
                install(apk);
            }

            @Override
            public void failed() {
                downloading = false;
                dismissDialog();
                dialog = new AlertDialog.Builder(activity)
                    .setTitle(R.string.update_failed)
                    .setMessage(R.string.update_failed_hint)
                    .setPositiveButton(R.string.update_retry, (d, w) -> {
                        dialog = null;
                        download(manifest);
                    })
                    .setNegativeButton(R.string.update_close, (d, w) -> dialog = null)
                    .setOnCancelListener(d -> dialog = null)
                    .show();
            }
        });
    }

    private void install(File apk) {
        if (ApkInstaller.canInstall(activity)) {
            try {
                ApkInstaller.install(activity, apk);
            } catch (ActivityNotFoundException | IllegalArgumentException e) {
                // 系统没有安装界面（不该发生）或者文件被清掉了：下次打开再来
            }
            return;
        }
        dialog = new AlertDialog.Builder(activity)
            .setTitle(R.string.update_permission_title)
            .setMessage(R.string.update_permission_hint)
            .setPositiveButton(R.string.update_open_settings, (d, w) -> {
                dialog = null;
                waitingForPermission = apk;
                try {
                    activity.startActivity(ApkInstaller.permissionSettings(activity));
                } catch (ActivityNotFoundException e) {
                    waitingForPermission = null;
                }
            })
            .setNegativeButton(R.string.update_cancel, (d, w) -> dialog = null)
            .setOnCancelListener(d -> dialog = null)
            .show();
    }

    private void showBlocker(UpdateManifest manifest) {
        if (blocker != null) {
            return;
        }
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

        TextView title = text(activity.getString(R.string.update_required_title), 22, Color.WHITE);
        title.setPadding(0, dp(20), 0, dp(8));
        box.addView(title);

        TextView hint = text(activity.getString(R.string.update_required_hint, manifest.version), 15, Color.parseColor("#b8c0d6"));
        hint.setPadding(0, 0, 0, dp(28));
        box.addView(hint);

        Button update = new Button(activity);
        update.setText(R.string.update_now);
        update.setAllCaps(false);
        update.setTextColor(Color.WHITE);
        update.setBackgroundTintList(ColorStateList.valueOf(ACCENT));
        update.setOnClickListener(v -> {
            if (!downloading) {
                download(required != null ? required : manifest);
            }
        });
        box.addView(update, new LinearLayout.LayoutParams(dp(200), ViewGroup.LayoutParams.WRAP_CONTENT));

        ViewGroup root = activity.findViewById(android.R.id.content);
        root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        blocker = box;
        back.setEnabled(true);
    }

    private void removeBlocker() {
        if (blocker != null) {
            ((ViewGroup) blocker.getParent()).removeView(blocker);
            blocker = null;
        }
        back.setEnabled(false);
    }

    private void dismissDialog() {
        if (dialog != null) {
            dialog.dismiss();
            dialog = null;
        }
    }

    /** 读清单，不用缓存；失败返回 null */
    private static String fetch(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(10_000);
            conn.setReadTimeout(10_000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Cache-Control", "no-cache");
            if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                return null;
            }
            try (InputStream in = conn.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                int n;
                while ((n = in.read(buffer)) != -1) {
                    out.write(buffer, 0, n);
                    if (out.size() > MAX_MANIFEST_BYTES) {
                        return null;
                    }
                }
                return out.toString(StandardCharsets.UTF_8.name());
            }
        } catch (IOException | ClassCastException e) {
            return null;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    /** https://chat.kunzzgroup.com/chat → https://chat.kunzzgroup.com；认不出返回 null（不检查） */
    static String originOf(String url) {
        if (url == null) {
            return null;
        }
        try {
            URI u = URI.create(url);
            if (u.getScheme() == null || u.getHost() == null) {
                return null;
            }
            return u.getScheme() + "://" + u.getHost() + (u.getPort() == -1 ? "" : ":" + u.getPort());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private TextView text(String value, int sp, int color) {
        TextView view = new TextView(activity);
        view.setText(value);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        view.setTextColor(color);
        view.setGravity(Gravity.CENTER);
        return view;
    }

    private int dp(int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }
}
