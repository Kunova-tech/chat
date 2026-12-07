package app.chat.mobile.update;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import app.chat.mobile.update.UpdateDecision.Decision;
import org.junit.Test;

public class UpdateDecisionTest {

    private static final String ORIGIN = "https://chat.kunzzgroup.com";
    private static final String SHA = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    private static String manifest(String extra) {
        return "{\"version\":\"0.2.0\",\"versionCode\":200,\"url\":\"/android/Chat-0.2.0.apk\",\"sha256\":\"" + SHA + "\"" + extra + "}";
    }

    @Test
    public void 已经是最新或更新就不用管() {
        assertEquals(Decision.NONE, UpdateDecision.decide(200, 200, 0));
        assertEquals(Decision.NONE, UpdateDecision.decide(201, 200, 100));
    }

    @Test
    public void 有新版但旧版还能用就问一下() {
        assertEquals(Decision.OPTIONAL, UpdateDecision.decide(100, 200, 100));
        assertEquals(Decision.OPTIONAL, UpdateDecision.decide(150, 200, 0));
    }

    @Test
    public void 低于最低版本就必须更新() {
        assertEquals(Decision.REQUIRED, UpdateDecision.decide(100, 200, 101));
    }

    @Test
    public void 最低版本写得比最新还高时不挡人() {
        // 清单写错了：没有能装的版本可以满足它，按最新版算
        assertEquals(Decision.REQUIRED, UpdateDecision.decide(100, 200, 900));
        assertEquals(Decision.NONE, UpdateDecision.decide(200, 200, 900));
    }

    @Test
    public void 清单正常时解析出版本和下载地址() {
        UpdateManifest m = UpdateManifest.parse(manifest(",\"minVersionCode\":150"), ORIGIN);
        assertNotNull(m);
        assertEquals("0.2.0", m.version);
        assertEquals(200, m.versionCode);
        assertEquals(150, m.minVersionCode);
        assertEquals(ORIGIN + "/android/Chat-0.2.0.apk", m.url);
        assertEquals(SHA, m.sha256);
        assertEquals(Decision.REQUIRED, UpdateDecision.decide(100, m));
        assertEquals(Decision.OPTIONAL, UpdateDecision.decide(160, m));
    }

    @Test
    public void 没写最低版本就是都能用() {
        UpdateManifest m = UpdateManifest.parse(manifest(""), ORIGIN);
        assertNotNull(m);
        assertEquals(0, m.minVersionCode);
    }

    @Test
    public void 清单坏了不挡住用户() {
        assertNull(UpdateManifest.parse(null, ORIGIN));
        assertNull(UpdateManifest.parse("", ORIGIN));
        assertNull(UpdateManifest.parse("<html>404</html>", ORIGIN));
        assertNull(UpdateManifest.parse("{\"versionCode\":200}", ORIGIN));
        assertNull(UpdateManifest.parse("{\"versionCode\":\"abc\",\"url\":\"/a.apk\",\"sha256\":\"" + SHA + "\"}", ORIGIN));
        assertNull(UpdateManifest.parse(manifest("").replace(SHA, "1234"), ORIGIN));
        assertEquals(Decision.NONE, UpdateDecision.decide(100, (UpdateManifest) null));
    }

    @Test
    public void 安装包只从自己的网站下载() {
        assertNull(UpdateManifest.parse(manifest("").replace("/android/Chat-0.2.0.apk", "https://evil.example/x.apk"), ORIGIN));
        assertNull(UpdateManifest.parse(manifest("").replace("/android/Chat-0.2.0.apk", "http://chat.kunzzgroup.com/x.apk"), ORIGIN));
        UpdateManifest full = UpdateManifest.parse(manifest("").replace("/android/Chat-0.2.0.apk", ORIGIN + "/android/a.apk"), ORIGIN);
        assertNotNull(full);
        assertEquals(ORIGIN + "/android/a.apk", full.url);
    }

    @Test
    public void 手动检查更新的结果() {
        UpdateManifest latest = new UpdateManifest("0.2.0", 200, 100, ORIGIN + "/android/Chat-0.2.0.apk", SHA);
        assertEquals("latest", UpdateDecision.outcome(200, latest));
        assertEquals("available", UpdateDecision.outcome(150, latest));
        assertEquals("required", UpdateDecision.outcome(99, latest));
        // 清单拿不到或者坏了
        assertEquals("failed", UpdateDecision.outcome(200, null));
    }
}
