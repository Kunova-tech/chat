package app.chat.mobile.call;

import app.chat.mobile.push.PushData;
import java.util.Map;

/**
 * 来电推送（data 里 type=call）的字段，见 docs/events.md「原生推送（安卓）」。
 */
public final class CallPayload {

    /** 来电界面上名字最多显示这么多字（按字符算，表情不会被切成两半） */
    static final int MAX_NAME = 80;

    public static final String VOICE = "voice";
    public static final String VIDEO = "video";

    public final String callId;
    public final String conversationId;
    public final String callerName;
    /** 站内地址，可能没有 */
    public final String callerAvatarUrl;
    /** voice 或 video */
    public final String kind;
    /** 点开后去的站内路径；推送里没有或者不是站内路径时用私聊的地址 */
    public final String url;
    /** 不响铃、不震动（被叫在免打扰里，或者把来电铃声关了）：推送里 silent=true，界面照样弹 */
    public final boolean silent;

    public CallPayload(String callId, String conversationId, String callerName, String callerAvatarUrl) {
        this(callId, conversationId, callerName, callerAvatarUrl, VOICE, null);
    }

    public CallPayload(String callId, String conversationId, String callerName, String callerAvatarUrl, String kind, String url) {
        this(callId, conversationId, callerName, callerAvatarUrl, kind, url, false);
    }

    public CallPayload(String callId, String conversationId, String callerName, String callerAvatarUrl, String kind, String url,
                       boolean silent) {
        this.callId = callId;
        this.conversationId = conversationId;
        this.callerName = callerName;
        this.callerAvatarUrl = callerAvatarUrl;
        this.kind = VIDEO.equals(kind) ? VIDEO : VOICE;
        this.url = PushData.isSitePath(url) ? url : "/chat/c/" + conversationId;
        this.silent = silent;
    }

    /** 缺 callId 或 conversationId 返回 null（不弹来电） */
    public static CallPayload parse(Map<String, String> data) {
        if (data == null) {
            return null;
        }
        String callId = blankToNull(data.get("callId"));
        String conversationId = blankToNull(data.get("conversationId"));
        if (callId == null || conversationId == null) {
            return null;
        }
        String name = data.get("callerName") == null ? "" : data.get("callerName").trim();
        if (name.codePointCount(0, name.length()) > MAX_NAME) {
            name = name.substring(0, name.offsetByCodePoints(0, MAX_NAME));
        }
        return new CallPayload(callId, conversationId, name, blankToNull(data.get("callerAvatarUrl")), data.get("kind"), data.get("url"),
            "true".equals(data.get("silent")));
    }

    private static String blankToNull(String value) {
        return value == null || value.trim().isEmpty() ? null : value;
    }
}
