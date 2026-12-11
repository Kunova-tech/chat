package app.chat.mobile.upload;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 外壳分片上传的规矩：块大小怎么变、什么错误能再试、地址怎么拼 */
public class UploadPlanTest {

    private static final int MB = 1024 * 1024;
    private static final String ID = "0b6f3f5e-8f0a-4c1e-9d55-2f3c1a7b9e10";

    @Test
    public void chunksGrowWhenFastAndShrinkWhenSlow() {
        assertEquals(8 * MB, UploadPlan.nextChunk(4 * MB, 2));
        assertEquals(16 * MB, UploadPlan.nextChunk(16 * MB, 1));
        assertEquals(4 * MB, UploadPlan.nextChunk(4 * MB, 15));
        assertEquals(2 * MB, UploadPlan.nextChunk(4 * MB, 40));
        assertEquals(MB, UploadPlan.nextChunk(MB, 40));
        assertEquals(MB, UploadPlan.afterFailure(MB));
    }

    @Test
    public void onlyNetworkAndServerTroubleIsRetried() {
        assertTrue(UploadPlan.retryable(0));
        assertTrue(UploadPlan.retryable(409));
        assertTrue(UploadPlan.retryable(429));
        assertTrue(UploadPlan.retryable(502));
        assertFalse(UploadPlan.retryable(401));
        assertFalse(UploadPlan.retryable(404));
        assertFalse(UploadPlan.retryable(413));
        assertTrue(UploadPlan.waitAfter(0) > 0);
        assertEquals(-1, UploadPlan.waitAfter(UploadPlan.RETRY_WAITS.length));
    }

    @Test
    public void urlsOnlyGoToTheSiteAndOnlyForAnUploadId() {
        assertEquals("https://chat.example.com/api/uploads/" + ID + "?offset=42",
            UploadPlan.partUrl("https://chat.example.com/", ID, 42));
        assertEquals("http://10.0.2.2:5173/api/uploads/" + ID, UploadPlan.statusUrl("http://10.0.2.2:5173", ID));
        // 网页给的 id 不能拼出别的接口
        assertNull(UploadPlan.partUrl("https://chat.example.com", "../calls/x/decline", 0));
        assertNull(UploadPlan.partUrl("https://chat.example.com", ID + "?x=1", 0));
        assertNull(UploadPlan.partUrl("file:///data", ID, 0));
        assertNull(UploadPlan.partUrl(null, ID, 0));
        assertNull(UploadPlan.partUrl("https://chat.example.com", ID, -1));
    }

    @Test
    public void readsWhatTheServerSaid() {
        assertEquals(1234, UploadPlan.received("{\"id\":\"" + ID + "\",\"size\":5000,\"received\":1234}"));
        assertEquals(-1, UploadPlan.received("<html>502</html>"));
        assertEquals("upload_not_found", UploadPlan.code("{\"code\":\"upload_not_found\",\"message\":\"Upload not found\"}"));
        assertNull(UploadPlan.code(null));
    }
}
