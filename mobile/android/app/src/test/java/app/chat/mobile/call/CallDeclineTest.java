package app.chat.mobile.call;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import org.junit.Test;

/** 在系统来电界面点「拒绝」：外壳自己用 WebView 的 Cookie 调 POST /api/calls/{callId}/decline */
public class CallDeclineTest {

    @Test
    public void readsTheCsrfTokenFromTheCookieHeader() {
        assertEquals("t+1", CallDecline.csrfFromCookies("SESSION=abc; XSRF-TOKEN=t%2B1"));
        assertEquals("x", CallDecline.csrfFromCookies("XSRF-TOKEN=x"));
        assertNull(CallDecline.csrfFromCookies("SESSION=abc"));
        assertNull(CallDecline.csrfFromCookies("MY-XSRF-TOKEN=nope"));
        assertNull(CallDecline.csrfFromCookies(null));
    }

    @Test
    public void buildsThePostWithBothHeaders() {
        CallDecline.Request request = CallDecline.request("http://10.0.2.2:5173/", "call-1", "SESSION=abc; XSRF-TOKEN=t%2B1", null);
        assertEquals("POST", request.method);
        assertEquals("http://10.0.2.2:5173/api/calls/call-1/decline", request.url);
        assertEquals("SESSION=abc; XSRF-TOKEN=t%2B1", request.headers.get("Cookie"));
        assertEquals("t+1", request.headers.get("X-XSRF-TOKEN"));
        assertFalse(request.needsCsrfFetch());
    }

    @Test
    public void anExplicitTokenWins() {
        CallDecline.Request request = CallDecline.request("https://chat.example", "call-1", "SESSION=abc", "fresh");
        assertEquals("fresh", request.headers.get("X-XSRF-TOKEN"));
        assertFalse(request.needsCsrfFetch());
    }

    @Test
    public void withoutXsrfCookieItFetchesOneFirst() {
        CallDecline.Request request = CallDecline.request("https://chat.example", "call-1", "SESSION=abc", null);
        assertTrue(request.needsCsrfFetch());
        assertNull(request.headers.get("X-XSRF-TOKEN"));

        CallDecline.Request fetch = CallDecline.csrfRequest("https://chat.example", "SESSION=abc");
        assertEquals("GET", fetch.method);
        assertEquals("https://chat.example/api/auth/csrf", fetch.url);
        assertEquals("SESSION=abc", fetch.headers.get("Cookie"));
    }

    @Test
    public void readsTheTokenFromSetCookie() {
        assertEquals("a/b", CallDecline.csrfFromSetCookie(Arrays.asList("OTHER=1; Path=/", "XSRF-TOKEN=a%2Fb; Path=/")));
        assertNull(CallDecline.csrfFromSetCookie(Collections.singletonList("OTHER=1")));
        assertNull(CallDecline.csrfFromSetCookie(null));
    }

    @Test
    public void oddCallIdsAreRefused() {
        assertNull(CallDecline.request("https://chat.example", "../auth/logout", "SESSION=abc", "t"));
        assertNull(CallDecline.request("https://chat.example", "", "SESSION=abc", "t"));
        assertNull(CallDecline.request("https://chat.example", null, "SESSION=abc", "t"));
        assertNull(CallDecline.request(null, "call-1", "SESSION=abc", "t"));
    }
}
