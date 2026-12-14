package app.chat.mobile.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertNull;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

/** 来电推送的数据（type=call），字段见 docs/events.md「原生推送（安卓）」 */
public class CallPayloadTest {

    private static Map<String, String> full() {
        Map<String, String> data = new HashMap<>();
        data.put("type", "call");
        data.put("callId", "call-1");
        data.put("conversationId", "c1");
        data.put("callerName", "王芳");
        data.put("callerAvatarUrl", "/api/users/u2/avatar");
        data.put("kind", "video");
        data.put("url", "/chat/c/c1");
        return data;
    }

    @Test
    public void parsesAllFields() {
        CallPayload call = CallPayload.parse(full());
        assertEquals("call-1", call.callId);
        assertEquals("c1", call.conversationId);
        assertEquals("王芳", call.callerName);
        assertEquals("/api/users/u2/avatar", call.callerAvatarUrl);
        assertEquals("video", call.kind);
        assertEquals("/chat/c/c1", call.url);
    }

    @Test
    public void kindDefaultsToVoice() {
        Map<String, String> data = full();
        data.remove("kind");
        assertEquals("voice", CallPayload.parse(data).kind);
        data.put("kind", "something-else");
        assertEquals("voice", CallPayload.parse(data).kind);
    }

    @Test
    public void urlFallsBackToTheChatWhenMissingOrNotASitePath() {
        Map<String, String> data = full();
        data.put("url", "https://evil.example/x");
        assertEquals("/chat/c/c1", CallPayload.parse(data).url);
        data.put("url", "//evil.example/x");
        assertEquals("/chat/c/c1", CallPayload.parse(data).url);
        data.remove("url");
        assertEquals("/chat/c/c1", CallPayload.parse(data).url);
    }

    @Test
    public void missingCallIdOrConversationIsNull() {
        Map<String, String> noCall = full();
        noCall.remove("callId");
        assertNull(CallPayload.parse(noCall));
        Map<String, String> noConversation = full();
        noConversation.put("conversationId", " ");
        assertNull(CallPayload.parse(noConversation));
        assertNull(CallPayload.parse(null));
    }

    @Test
    public void longCallerNamesAreCutTo80Characters() {
        Map<String, String> data = full();
        data.put("callerName", "名".repeat(200));
        assertEquals(80, CallPayload.parse(data).callerName.codePointCount(0, CallPayload.parse(data).callerName.length()));
    }

    @Test
    public void emojiAreNotCutInHalf() {
        Map<String, String> data = full();
        data.put("callerName", "😀".repeat(100));
        String name = CallPayload.parse(data).callerName;
        assertEquals(80, name.codePointCount(0, name.length()));
        assertEquals("😀".repeat(80), name);
    }

    @Test
    public void missingNameFallsBackToEmpty() {
        Map<String, String> data = full();
        data.remove("callerName");
        data.remove("callerAvatarUrl");
        CallPayload call = CallPayload.parse(data);
        assertEquals("", call.callerName);
        assertNull(call.callerAvatarUrl);
    }

    @Test
    public void silentOnlyWhenThePushSaysSo() {
        assertFalse(CallPayload.parse(full()).silent);
        Map<String, String> data = full();
        data.put("silent", "true");
        assertTrue(CallPayload.parse(data).silent);
        data.put("silent", "yes");
        assertFalse(CallPayload.parse(data).silent);
    }

    @Test
    public void callerIdAndDepartmentFollowThePhoneLanguage() {
        Map<String, String> data = full();
        data.put("callerId", "u2");
        data.put("callerDepartmentZh", "多媒体部");
        data.put("callerDepartmentEn", "Multimedia");
        assertEquals("u2", CallPayload.parse(data, "zh").callerId);
        assertEquals("多媒体部", CallPayload.parse(data, "zh").callerDepartment);
        assertEquals("Multimedia", CallPayload.parse(data, "en").callerDepartment);
        // 缺的那个用另一个顶上
        data.remove("callerDepartmentEn");
        assertEquals("多媒体部", CallPayload.parse(data, "en").callerDepartment);
        data.put("callerDepartmentZh", "  ");
        assertNull(CallPayload.parse(data, "zh").callerDepartment);
    }

    @Test
    public void oldServersSendNoCallerIdOrDepartment() {
        CallPayload call = CallPayload.parse(full(), "zh");
        assertNull(call.callerId);
        assertNull(call.callerDepartment);
    }
}
