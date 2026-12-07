package app.chat.mobile.call;

import android.content.Context;
import android.util.Log;
import android.webkit.CookieManager;
import com.getcapacitor.CapConfig;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 在系统来电界面上点了「拒绝」：App 不打开，外壳自己调 POST /api/calls/{callId}/decline，主叫马上看到「对方已拒绝」。
 * 用 WebView 存的 Cookie（登录状态）和防伪令牌（XSRF-TOKEN Cookie，没有就先 GET /api/auth/csrf 拿一个）。
 * 网络请求在后台线程，失败只记一行日志（不记 Cookie、令牌）。
 */
public final class CallDecline {

    private static final String TAG = "ChatCall";
    private static final String XSRF_COOKIE = "XSRF-TOKEN";
    /** 后端的 callId 是 uuid；别的字符一律不要，免得拼进地址变成别的接口 */
    private static final Pattern SAFE_ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    /** 拒绝在 BroadcastReceiver 里做，系统只给十来秒：两个请求各最多 4 秒 */
    private static final int TIMEOUT_MILLIS = 4_000;

    private CallDecline() {}

    /** 要发的一个请求（纯数据，方便测） */
    public static final class Request {
        public final String method;
        public final String url;
        public final Map<String, String> headers;

        Request(String method, String url, Map<String, String> headers) {
            this.method = method;
            this.url = url;
            this.headers = Collections.unmodifiableMap(headers);
        }

        /** 还没有防伪令牌：先 GET /api/auth/csrf 拿 */
        public boolean needsCsrfFetch() {
            return "POST".equals(method) && !headers.containsKey("X-XSRF-TOKEN");
        }
    }

    /**
     * 拒绝的请求。csrfToken 为 null 时从 cookieHeader 里的 XSRF-TOKEN 取；callId 或 baseUrl 不对返回 null
     */
    public static Request request(String baseUrl, String callId, String cookieHeader, String csrfToken) {
        if (baseUrl == null || callId == null || !SAFE_ID.matcher(callId).matches()) {
            return null;
        }
        String token = csrfToken != null ? csrfToken : csrfFromCookies(cookieHeader);
        Map<String, String> headers = cookies(cookieHeader);
        if (token != null) {
            headers.put("X-XSRF-TOKEN", token);
        }
        return new Request("POST", trim(baseUrl) + "/api/calls/" + callId + "/decline", headers);
    }

    /** 拿防伪令牌的请求：后端在响应里用 Set-Cookie 写 XSRF-TOKEN */
    public static Request csrfRequest(String baseUrl, String cookieHeader) {
        return new Request("GET", trim(baseUrl) + "/api/auth/csrf", cookies(cookieHeader));
    }

    /** "SESSION=abc; XSRF-TOKEN=t%2B1" → "t+1"；没有返回 null */
    public static String csrfFromCookies(String cookieHeader) {
        if (cookieHeader == null) {
            return null;
        }
        for (String part : cookieHeader.split(";")) {
            String token = valueOf(part.trim());
            if (token != null) {
                return token;
            }
        }
        return null;
    }

    /** 响应里的 Set-Cookie 头（每个一行）里找 XSRF-TOKEN */
    public static String csrfFromSetCookie(List<String> setCookies) {
        if (setCookies == null) {
            return null;
        }
        for (String header : setCookies) {
            if (header == null) {
                continue;
            }
            String token = valueOf(header.split(";", 2)[0].trim());
            if (token != null) {
                return token;
            }
        }
        return null;
    }

    /** 在后台线程里拒绝；做完（成功失败都算）调 done（可以是 null） */
    public static void send(Context context, String callId, Runnable done) {
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                decline(app, callId);
            } catch (Exception e) {
                // 只记类型，不记地址里的东西和 Cookie
                Log.w(TAG, "decline failed: " + e.getClass().getSimpleName());
            } finally {
                if (done != null) {
                    done.run();
                }
            }
        }, "call-decline").start();
    }

    private static void decline(Context context, String callId) throws Exception {
        String baseUrl = CapConfig.loadDefault(context).getServerUrl();
        CookieManager cookieManager = CookieManager.getInstance();
        String cookies = baseUrl == null ? null : cookieManager.getCookie(baseUrl);
        Request request = request(baseUrl, callId, cookies, null);
        if (request == null) {
            Log.w(TAG, "decline skipped: no site or bad call id");
            return;
        }
        if (request.needsCsrfFetch()) {
            // XSRF-TOKEN 是会话 Cookie，App 被系统关掉后就没了：先拿一个新的，也存回 WebView 给网页用
            List<String> setCookies = execute(csrfRequest(baseUrl, cookies)).setCookies;
            String token = csrfFromSetCookie(setCookies);
            if (token == null) {
                Log.w(TAG, "decline skipped: no csrf token");
                return;
            }
            for (String header : setCookies) {
                cookieManager.setCookie(baseUrl, header);
            }
            String withToken = cookies == null ? XSRF_COOKIE + "=" + token : cookies + "; " + XSRF_COOKIE + "=" + token;
            request = request(baseUrl, callId, withToken, token);
        }
        int status = execute(request).status;
        if (status >= 300) {
            // 通话早结束了（404）、没登录（401）等：主叫那边 30 秒后自己算没接
            Log.w(TAG, "decline returned " + status);
        }
    }

    private static final class Response {
        final int status;
        final List<String> setCookies;

        Response(int status, List<String> setCookies) {
            this.status = status;
            this.setCookies = setCookies;
        }
    }

    private static Response execute(Request request) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(request.url).openConnection();
        try {
            connection.setRequestMethod(request.method);
            connection.setConnectTimeout(TIMEOUT_MILLIS);
            connection.setReadTimeout(TIMEOUT_MILLIS);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            for (Map.Entry<String, String> header : request.headers.entrySet()) {
                connection.setRequestProperty(header.getKey(), header.getValue());
            }
            if ("POST".equals(request.method)) {
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(0);
                connection.getOutputStream().close();
            }
            int status = connection.getResponseCode();
            List<String> setCookies = connection.getHeaderFields().get("Set-Cookie");
            if (setCookies == null) {
                setCookies = connection.getHeaderFields().get("set-cookie");
            }
            return new Response(status, setCookies == null ? Collections.emptyList() : setCookies);
        } finally {
            connection.disconnect();
        }
    }

    private static Map<String, String> cookies(String cookieHeader) {
        Map<String, String> headers = new LinkedHashMap<>();
        if (cookieHeader != null && !cookieHeader.isEmpty()) {
            headers.put("Cookie", cookieHeader);
        }
        return headers;
    }

    /** "XSRF-TOKEN=值" → 解码后的值；别的 Cookie 返回 null */
    private static String valueOf(String pair) {
        if (!pair.startsWith(XSRF_COOKIE + "=")) {
            return null;
        }
        String raw = pair.substring(XSRF_COOKIE.length() + 1);
        if (raw.isEmpty()) {
            return null;
        }
        try {
            // 和网页的 decodeURIComponent 一样：+ 就是 +，不当成空格
            return URLDecoder.decode(raw.replace("+", "%2B"), StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return raw;
        }
    }

    private static String trim(String baseUrl) {
        return baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
    }
}
