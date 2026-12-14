package app.chat.mobile.push;

import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 推送里的 data（字段见 docs/events.md「原生推送（安卓）」）。不认识或者不完整的返回 null，什么也不做：
 * 点通知只会打开站内地址（/ 开头），不会被一条推送带去别的网站。
 */
public final class PushData {

    public enum Kind { MESSAGE, READ }

    static final String TEST_TAG = "test";

    public final Kind kind;
    public final String conversationId;
    public final String title;
    public final String body;
    public final String url;
    public final boolean mention;
    public final long seq;
    /** 用户把消息提示音关了（推送里 sound=off）：用不响、不震动的渠道 */
    public final boolean silent;

    private PushData(Kind kind, String conversationId, String title, String body, String url, boolean mention, long seq,
                     boolean silent) {
        this.kind = kind;
        this.conversationId = conversationId;
        this.title = title;
        this.body = body;
        this.url = url;
        this.mention = mention;
        this.seq = seq;
        this.silent = silent;
    }

    public static PushData parse(Map<String, String> data) {
        if (data == null) {
            return null;
        }
        String type = data.get("type");
        if ("message".equals(type)) {
            String url = data.get("url");
            // 测试通知没有会话，用 tag（"test"）当分组
            String conversationId = data.containsKey("conversationId") ? data.get("conversationId") : data.get("tag");
            if (!isSitePath(url) || isBlank(conversationId)) {
                return null;
            }
            return new PushData(Kind.MESSAGE, conversationId, nonNull(data.get("title")), nonNull(data.get("body")), url,
                "true".equals(data.get("mention")), 0, "off".equals(data.get("sound")));
        }
        if ("read".equals(type)) {
            String conversationId = data.get("conversationId");
            if (isBlank(conversationId)) {
                return null;
            }
            try {
                return new PushData(Kind.READ, conversationId, "", "", null, false, Long.parseLong(data.get("seq")), false);
            } catch (NumberFormatException e) {
                return null;
            }
        }
        return null;
    }

    /** 华为推送的 data 是一个 JSON 字符串 */
    public static PushData parseJson(String json) {
        Map<String, String> map = jsonToMap(json);
        return map == null ? null : parse(map);
    }

    /** 华为推送的 data（JSON 字符串）换成和 FCM 一样的 Map；不是 JSON 返回 null */
    public static Map<String, String> jsonToMap(String json) {
        try {
            JSONObject object = new JSONObject(json);
            Map<String, String> map = new HashMap<>();
            for (Iterator<String> keys = object.keys(); keys.hasNext(); ) {
                String key = keys.next();
                map.put(key, object.optString(key));
            }
            return map;
        } catch (JSONException | RuntimeException e) {
            return null;
        }
    }

    /** 站内地址：/ 开头，不是 //（那是别的网站） */
    /**
     * 要不要弹系统通知。App 在前台时新消息不弹（WebSocket 已经在更新页面）；
     * 但「发一条测试通知」本来就是在 App 里点的，它总要弹（后端发的测试推送 tag 是 "test"，会话 id 是 uuid，不会撞）
     */
    public boolean showsPopup(boolean appInForeground) {
        return kind == Kind.MESSAGE && (!appInForeground || TEST_TAG.equals(conversationId));
    }

    public static boolean isSitePath(String url) {
        return url != null && url.startsWith("/") && !url.startsWith("//") && !url.contains("\\");
    }

    private static boolean isBlank(String value) {
        return value == null || value.trim().isEmpty();
    }

    private static String nonNull(String value) {
        return value == null ? "" : value;
    }
}
