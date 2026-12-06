package app.chat.mobile.call;

import java.util.Map;

/**
 * 来电推送（data 里 type=call）的字段。后端现在还不发，项目 3（语音、视频通话）接上；字段到时可以改，见 docs/events.md。
 */
public final class CallPayload {

    /** 来电界面上名字最多显示这么多字（按字符算，表情不会被切成两半） */
    static final int MAX_NAME = 80;

    public final String callId;
    public final String conversationId;
    public final String callerName;
    /** 站内地址，可能没有 */
    public final String callerAvatarUrl;

    public CallPayload(String callId, String conversationId, String callerName, String callerAvatarUrl) {
        this.callId = callId;
        this.conversationId = conversationId;
        this.callerName = callerName;
        this.callerAvatarUrl = callerAvatarUrl;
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
        return new CallPayload(callId, conversationId, name, blankToNull(data.get("callerAvatarUrl")));
    }

    private static String blankToNull(String value) {
        return value == null || value.trim().isEmpty() ? null : value;
    }
}
