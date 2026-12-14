package app.chat.mobile.call;

import app.chat.mobile.push.PushData;
import java.util.Locale;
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
    /** 来电人的 id：没有头像照片时按它给名字头一个字配色（和网页一样）。旧服务器不带，是 null */
    public final String callerId;
    /** 来电人的部门（按手机语言挑好的中文名或英文名），没有是 null */
    public final String callerDepartment;

    public CallPayload(String callId, String conversationId, String callerName, String callerAvatarUrl) {
        this(callId, conversationId, callerName, callerAvatarUrl, VOICE, null);
    }

    public CallPayload(String callId, String conversationId, String callerName, String callerAvatarUrl, String kind, String url) {
        this(callId, conversationId, callerName, callerAvatarUrl, kind, url, false);
    }

    public CallPayload(String callId, String conversationId, String callerName, String callerAvatarUrl, String kind, String url,
                       boolean silent) {
        this(callId, conversationId, callerName, callerAvatarUrl, kind, url, silent, null, null);
    }

    public CallPayload(String callId, String conversationId, String callerName, String callerAvatarUrl, String kind, String url,
                       boolean silent, String callerId, String callerDepartment) {
        this.callId = callId;
        this.conversationId = conversationId;
        this.callerName = callerName;
        this.callerAvatarUrl = callerAvatarUrl;
        this.kind = VIDEO.equals(kind) ? VIDEO : VOICE;
        this.url = PushData.isSitePath(url) ? url : "/chat/c/" + conversationId;
        this.silent = silent;
        this.callerId = callerId;
        this.callerDepartment = callerDepartment;
    }

    /** 缺 callId 或 conversationId 返回 null（不弹来电）。部门按手机的语言挑 */
    public static CallPayload parse(Map<String, String> data) {
        return parse(data, Locale.getDefault().getLanguage());
    }

    static CallPayload parse(Map<String, String> data, String language) {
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
            "true".equals(data.get("silent")), blankToNull(data.get("callerId")),
            department(data.get("callerDepartmentZh"), data.get("callerDepartmentEn"), language));
    }

    /** 和网页 departmentLabel 一样：中文手机用中文名，别的语言用英文名，缺的那个用另一个顶上；都没有是 null */
    static String department(String zh, String en, String language) {
        String z = blankToNull(zh);
        String e = blankToNull(en);
        String picked = language != null && language.startsWith("zh") ? (z != null ? z : e) : (e != null ? e : z);
        return picked == null ? null : picked.trim();
    }

    private static String blankToNull(String value) {
        return value == null || value.trim().isEmpty() ? null : value;
    }
}
