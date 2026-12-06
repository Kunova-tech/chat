package app.chat.mobile.lock;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.biometric.BiometricManager;

/**
 * 「打开 App 时验证身份」的设置：存在这台手机上（每台设备分开，和通知一样），不上传服务器。
 * 验证用指纹、人脸，或者手机的锁屏密码 / 图案（没录指纹的手机也能用）。
 */
public final class AppLock {

    /** 网页上能选的几个时间（秒）：立即、1 分钟、5 分钟、15 分钟 */
    public static final int[] CHOICES = { 0, 60, 300, 900 };
    public static final int DEFAULT_AFTER_SECONDS = 60;

    private static final String PREFS = "app_lock";
    private static final String ENABLED = "enabled";
    private static final String AFTER = "after_seconds";

    private final SharedPreferences prefs;
    private final Context context;

    public AppLock(Context context) {
        this.context = context.getApplicationContext();
        this.prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public boolean enabled() {
        return prefs.getBoolean(ENABLED, false);
    }

    public int afterSeconds() {
        return normalize(prefs.getInt(AFTER, DEFAULT_AFTER_SECONDS));
    }

    public void save(boolean enabled, int afterSeconds) {
        prefs.edit().putBoolean(ENABLED, enabled).putInt(AFTER, normalize(afterSeconds)).apply();
    }

    /** 不在几个选项里的值按 1 分钟算 */
    public static int normalize(int afterSeconds) {
        for (int choice : CHOICES) {
            if (choice == afterSeconds) {
                return afterSeconds;
            }
        }
        return DEFAULT_AFTER_SECONDS;
    }

    /** 安卓 9、10 不支持「强指纹或锁屏密码」这个组合，用「指纹或锁屏密码」 */
    public static int authenticators() {
        int biometric = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            ? BiometricManager.Authenticators.BIOMETRIC_STRONG
            : BiometricManager.Authenticators.BIOMETRIC_WEAK;
        return biometric | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    }

    /** 手机设置了锁屏（密码、图案、指纹之一）才能用 */
    public boolean available() {
        return BiometricManager.from(context).canAuthenticate(authenticators()) == BiometricManager.BIOMETRIC_SUCCESS;
    }
}
