package app.chat.mobile.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** App 在前台时网页自己响铃，外壳不弹系统来电界面；在后台（或者没开）才弹 */
public class IncomingCallPolicyTest {

    @Test
    public void foregroundDoesNotShowTheSystemScreen() {
        assertFalse(IncomingCall.shouldShowSystemScreen(true));
    }

    @Test
    public void backgroundShowsTheSystemScreen() {
        assertTrue(IncomingCall.shouldShowSystemScreen(false));
    }

    @Test
    public void answeringDismissesThatCallsRinging() {
        assertEquals("call-1", IncomingCall.callToDismissOnOpen(IncomingCall.ACTION_ACCEPT, "call-1"));
        assertNull(IncomingCall.callToDismissOnOpen(IncomingCall.ACTION_ACCEPT, null));
        assertNull(IncomingCall.callToDismissOnOpen(IncomingCall.ACTION_ACCEPT, ""));
        assertNull(IncomingCall.callToDismissOnOpen("app.chat.mobile.OPEN_URL", "call-1"));
        assertNull(IncomingCall.callToDismissOnOpen(null, "call-1"));
    }

    @Test
    public void eachCallHasItsOwnNotificationTag() {
        // 取消来电只收起同一个 callId 的界面：通知按 callId 区分
        assertEquals("call:call-1", IncomingCall.tag("call-1"));
        assertNotEquals(IncomingCall.tag("call-1"), IncomingCall.tag("call-2"));
    }
}
