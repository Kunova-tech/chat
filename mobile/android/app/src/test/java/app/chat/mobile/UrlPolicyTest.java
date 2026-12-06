package app.chat.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** 点了聊天室的链接（邮件里的会话链接、设密码链接）：自己网站的在 App 里打开，别的不管 */
public class UrlPolicyTest {

    private static final String SITE = "https://chat.kunzzgroup.com";

    @Test
    public void ownLinkGivesPathQueryAndHash() {
        assertEquals("/t/t1/c/c1?m=9&seq=4#x", UrlPolicy.pathForAppLink("https://chat.kunzzgroup.com/t/t1/c/c1?m=9&seq=4#x", SITE));
        assertEquals("/set-password?token=abc", UrlPolicy.pathForAppLink("https://chat.kunzzgroup.com/set-password?token=abc", SITE));
    }

    @Test
    public void rootBecomesSlash() {
        assertEquals("/", UrlPolicy.pathForAppLink("https://chat.kunzzgroup.com", SITE));
    }

    @Test
    public void hostIsCaseInsensitive() {
        assertEquals("/chat", UrlPolicy.pathForAppLink("https://Chat.KunzzGroup.com/chat", SITE));
    }

    @Test
    public void otherSitesAreNotOurs() {
        assertNull(UrlPolicy.pathForAppLink("https://evil.example/chat", SITE));
        assertNull(UrlPolicy.pathForAppLink("https://chat.kunzzgroup.com.evil.example/chat", SITE));
        assertNull(UrlPolicy.pathForAppLink("http://chat.kunzzgroup.com/chat", SITE));
        assertNull(UrlPolicy.pathForAppLink("https://chat.kunzzgroup.com:8443/chat", SITE));
        assertNull(UrlPolicy.pathForAppLink("https://user@chat.kunzzgroup.com/chat", SITE));
    }

    @Test
    public void garbageIsNotOurs() {
        assertNull(UrlPolicy.pathForAppLink("not a url", SITE));
        assertNull(UrlPolicy.pathForAppLink(null, SITE));
        assertNull(UrlPolicy.pathForAppLink("javascript:alert(1)", SITE));
    }

    @Test
    public void devSiteOnLanWorksToo() {
        assertEquals("/chat/c/1", UrlPolicy.pathForAppLink("http://10.0.2.2:5173/chat/c/1", "http://10.0.2.2:5173"));
    }
}
