package app.chat.mobile.upload;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 外壳自己分片上传（{@link ShellUpload}）的规矩，和网页 api/uploads.ts 一样。纯计算，方便在电脑上测：
 * 一块从 4 MB 开始，网快（不到 8 秒）加倍、网慢（超过 25 秒）减半，在 1–16 MB 之间（后端一块最多收 16 MB）；
 * 一块失败（断网、超时、服务器忙或正在部署）等一下再试，试完这几次还不行才算失败。
 */
public final class UploadPlan {

    public static final int FIRST_CHUNK = 4 * 1024 * 1024;
    public static final int MIN_CHUNK = 1024 * 1024;
    public static final int MAX_CHUNK = 16 * 1024 * 1024;
    /** 一块失败后等多久再试（毫秒），加起来一分多钟 */
    static final long[] RETRY_WAITS = {1000, 2000, 4000, 8000, 15_000, 15_000, 15_000};
    /** 后端的 uploadId 是 uuid；别的字符一律不要，免得拼进地址变成别的接口 */
    private static final Pattern SAFE_ID = Pattern.compile("[0-9a-fA-F-]{36}");
    private static final Pattern RECEIVED = Pattern.compile("\"received\"\\s*:\\s*(\\d+)");

    private UploadPlan() {}

    /** 传完一块用了 seconds 秒，下一块多大 */
    public static int nextChunk(int current, double seconds) {
        if (seconds < 8) {
            return Math.min(MAX_CHUNK, current * 2);
        }
        if (seconds > 25) {
            return Math.max(MIN_CHUNK, current / 2);
        }
        return current;
    }

    /** 失败以后下一块小一点（可能是块太大、网太慢） */
    public static int afterFailure(int current) {
        return Math.max(MIN_CHUNK, current / 2);
    }

    /** 第 failures 次失败（从 0 数）后等多久；-1 是不再试了 */
    public static long waitAfter(int failures) {
        return failures < RETRY_WAITS.length ? RETRY_WAITS[failures] : -1;
    }

    /** 断网（status 0）、位置对不上（409，查一下再接着传）、太忙（429）、服务器出错或正在部署（5xx）可以再试 */
    public static boolean retryable(int status) {
        return status == 0 || status == 409 || status == 429 || status >= 500;
    }

    /** 传一块的地址；uploadId 不对、网站地址不对返回 null */
    public static String partUrl(String baseUrl, String uploadId, long offset) {
        String status = statusUrl(baseUrl, uploadId);
        return status == null || offset < 0 ? null : status + "?offset=" + offset;
    }

    /** 查进度的地址 */
    public static String statusUrl(String baseUrl, String uploadId) {
        if (baseUrl == null || !(baseUrl.startsWith("https://") || baseUrl.startsWith("http://"))
            || uploadId == null || !SAFE_ID.matcher(uploadId).matches()) {
            return null;
        }
        String base = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        return base + "/api/uploads/" + uploadId;
    }

    private static final Pattern CODE = Pattern.compile("\"code\"\\s*:\\s*\"([a-z_]{1,40})\"");

    /** 后端错误 {"code":"upload_not_found",…} 里的 code；没有返回 null */
    public static String code(String json) {
        if (json == null) {
            return null;
        }
        Matcher m = CODE.matcher(json);
        return m.find() ? m.group(1) : null;
    }

    /** 后端回的 {"id":…,"size":…,"received":123} 里的 received；没有返回 -1 */
    public static long received(String json) {
        if (json == null) {
            return -1;
        }
        Matcher m = RECEIVED.matcher(json);
        return m.find() ? Long.parseLong(m.group(1)) : -1;
    }
}
