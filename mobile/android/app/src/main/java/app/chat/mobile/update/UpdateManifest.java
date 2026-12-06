package app.chat.mobile.update;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 服务器上的 /android/latest.json（mobile/scripts/release.mjs 写的）：
 * {"version":"0.2.0","versionCode":200,"minVersionCode":100,"url":"/android/Chat-0.2.0.apk","sha256":"…"}
 * minVersionCode 可以不写（都能用）。url 可以是站内路径，只认自己网站上的地址。
 */
public final class UpdateManifest {

    private static final Pattern SHA256 = Pattern.compile("[0-9a-f]{64}");

    public final String version;
    public final int versionCode;
    public final int minVersionCode;
    /** 完整地址 */
    public final String url;
    /** 小写十六进制 */
    public final String sha256;

    UpdateManifest(String version, int versionCode, int minVersionCode, String url, String sha256) {
        this.version = version;
        this.versionCode = versionCode;
        this.minVersionCode = minVersionCode;
        this.url = url;
        this.sha256 = sha256;
    }

    /** 坏的、缺字段的、安装包不在自己网站上的，都返回 null */
    public static UpdateManifest parse(String json, String appOrigin) {
        if (json == null || json.isEmpty()) {
            return null;
        }
        try {
            JSONObject o = new JSONObject(json);
            if (!(o.opt("versionCode") instanceof Number)) {
                return null;
            }
            int code = o.getInt("versionCode");
            Object min = o.opt("minVersionCode");
            int minCode = min instanceof Number ? ((Number) min).intValue() : 0;
            String sha = o.optString("sha256", "").toLowerCase(Locale.ROOT);
            String url = resolve(o.optString("url", ""), appOrigin);
            if (code <= 0 || url == null || !SHA256.matcher(sha).matches()) {
                return null;
            }
            return new UpdateManifest(o.optString("version", ""), code, minCode, url, sha);
        } catch (JSONException e) {
            return null;
        }
    }

    private static String resolve(String url, String appOrigin) {
        if (url.isEmpty()) {
            return null;
        }
        try {
            URI origin = URI.create(appOrigin);
            URI full = origin.resolve(url);
            boolean sameSite = origin.getScheme().equalsIgnoreCase(full.getScheme())
                && origin.getHost() != null && origin.getHost().equalsIgnoreCase(full.getHost())
                && origin.getPort() == full.getPort();
            return sameSite ? full.toString() : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
