package app.chat.mobile.push;

import android.content.Context;
import app.chat.mobile.BuildConfig;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.firebase.FirebaseApp;
import com.huawei.hms.api.HuaweiApiAvailability;

/** 这台手机用哪家推送：有谷歌服务用 FCM，没有但有华为服务用华为推送，都没有（或者没配）就收不到 */
public final class PushProviders {

    public static final String FCM = "fcm";
    public static final String HMS = "hms";
    public static final String NONE = "none";

    private PushProviders() {
    }

    public static String pick(Context context) {
        if (hasGoogle(context) && firebaseConfigured(context)) {
            return FCM;
        }
        if (hasHuawei(context) && !BuildConfig.HMS_APP_ID.isEmpty()) {
            return HMS;
        }
        return NONE;
    }

    /** 收不到时的原因：no-services（手机上两家都没有）或 not-configured（有，但这个安装包没配那家） */
    public static String reasonWhenNone(Context context) {
        return hasGoogle(context) || hasHuawei(context) ? "not-configured" : "no-services";
    }

    private static boolean hasGoogle(Context context) {
        try {
            return GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS;
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** google-services.json 打进包里时 Firebase 会自动初始化 */
    private static boolean firebaseConfigured(Context context) {
        return !FirebaseApp.getApps(context).isEmpty();
    }

    private static boolean hasHuawei(Context context) {
        try {
            return HuaweiApiAvailability.getInstance().isHuaweiMobileServicesAvailable(context)
                == com.huawei.hms.api.ConnectionResult.SUCCESS;
        } catch (RuntimeException | NoClassDefFoundError e) {
            return false;
        }
    }
}
