package app.chat.mobile.push;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

public class PushDataTest {

    private static Map<String, String> message() {
        var data = new HashMap<String, String>();
        data.put("type", "message");
        data.put("title", "Admin · #综合");
        data.put("body", "@Member 看一下");
        data.put("url", "/t/t1/c/c1");
        data.put("conversationId", "c1");
        data.put("mention", "true");
        return data;
    }

    @Test
    public void parsesANewMessage() {
        var push = PushData.parse(message());
        assertEquals(PushData.Kind.MESSAGE, push.kind);
        assertEquals("Admin · #综合", push.title);
        assertEquals("@Member 看一下", push.body);
        assertEquals("/t/t1/c/c1", push.url);
        assertEquals("c1", push.conversationId);
        assertTrue(push.mention);
    }

    @Test
    public void aMessageNeedsASitePathAndAConversation() {
        var noUrl = message();
        noUrl.remove("url");
        assertNull(PushData.parse(noUrl));
        var external = message();
        external.put("url", "https://evil.example/");
        assertNull(PushData.parse(external));
        var protocolRelative = message();
        protocolRelative.put("url", "//evil.example/");
        assertNull(PushData.parse(protocolRelative));
        var noConversation = message();
        noConversation.remove("conversationId");
        assertNull(PushData.parse(noConversation));
    }

    @Test
    public void mentionDefaultsToFalseAndTheTestPushHasNoConversation() {
        var test = new HashMap<String, String>();
        test.put("type", "message");
        test.put("title", "通知已开启");
        test.put("body", "以后有人私聊你或 @你 时，会在这里提醒你。");
        test.put("url", "/profile");
        test.put("tag", "test");
        var push = PushData.parse(test);
        assertEquals("test", push.conversationId);
        assertFalse(push.mention);
    }

    @Test
    public void parsesAReadSync() {
        var data = new HashMap<String, String>();
        data.put("type", "read");
        data.put("conversationId", "c1");
        data.put("seq", "7");
        var push = PushData.parse(data);
        assertEquals(PushData.Kind.READ, push.kind);
        assertEquals("c1", push.conversationId);
        assertEquals(7L, push.seq);
    }

    @Test
    public void unknownOrBrokenDataIsIgnored() {
        var unknown = new HashMap<String, String>();
        unknown.put("type", "party");
        assertNull(PushData.parse(unknown));
        assertNull(PushData.parse(new HashMap<>()));
        var badSeq = new HashMap<String, String>();
        badSeq.put("type", "read");
        badSeq.put("conversationId", "c1");
        badSeq.put("seq", "lots");
        assertNull(PushData.parse(badSeq));
    }

    @Test
    public void huaweiDataIsAJsonString() {
        var push = PushData.parseJson("{\"type\":\"read\",\"conversationId\":\"c1\",\"seq\":\"3\"}");
        assertEquals(PushData.Kind.READ, push.kind);
        assertNull(PushData.parseJson("not json"));
    }

    @Test
    public void appInForegroundDoesNotPopNewMessagesButTheTestNotificationStillShows() {
        var push = PushData.parse(message());
        assertTrue(push.showsPopup(false));
        assertFalse(push.showsPopup(true));
        var test = new HashMap<String, String>();
        test.put("type", "message");
        test.put("title", "Chat");
        test.put("body", "test");
        test.put("url", "/profile");
        test.put("tag", "test");
        // 「发一条测试通知」是在 App 里点的，App 一定在前台：不弹的话用户以为通知坏了
        assertTrue(PushData.parse(test).showsPopup(true));
    }

    @Test
    public void soundOffMeansASilentNotification() {
        assertFalse(PushData.parse(message()).silent);
        var off = message();
        off.put("sound", "off");
        assertTrue(PushData.parse(off).silent);
        var chime = message();
        chime.put("sound", "chime");
        assertFalse(PushData.parse(chime).silent);
    }
}
