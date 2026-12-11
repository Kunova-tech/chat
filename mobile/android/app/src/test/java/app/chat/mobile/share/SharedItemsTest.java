package app.chat.mobile.share;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** 别的 App 分享进来的东西：文字一条，文件最多 10 个，单个超过 25 MB 的不带 */
public class SharedItemsTest {

    private static SharedItems.Candidate file(String name, long size) {
        return new SharedItems.Candidate("content://x/" + name, name, "image/jpeg", size);
    }

    @Test
    public void textBecomesOneTextItem() {
        SharedItems.Plan plan = SharedItems.plan("看看这个 https://example.com", List.of());
        assertEquals("看看这个 https://example.com", plan.text);
        assertEquals(0, plan.files.size());
    }

    @Test
    public void blankTextIsDropped() {
        assertNull(SharedItems.plan("  \n", List.of()).text);
    }

    @Test
    public void severalStreamsBecomeSeveralFiles() {
        SharedItems.Plan plan = SharedItems.plan(null, List.of(file("a.jpg", 10), file("b.jpg", 20)));
        assertNull(plan.text);
        assertEquals(2, plan.files.size());
        assertEquals("b.jpg", plan.files.get(1).name);
    }

    @Test
    public void filesOver25MbGoToTooLarge() {
        long limit = 25L * 1024 * 1024;
        SharedItems.Plan plan = SharedItems.plan(null, List.of(file("ok.pdf", limit), file("big.mp4", limit + 1)));
        assertEquals(1, plan.files.size());
        assertEquals(List.of("big.mp4"), plan.tooLarge);
    }

    @Test
    public void videosMayBeUpTo100Mb() {
        long mb = 1024L * 1024;
        SharedItems.Candidate ok = new SharedItems.Candidate("content://x/v1", "v1.mp4", "video/mp4", 100 * mb);
        SharedItems.Candidate big = new SharedItems.Candidate("content://x/v2", "v2.mp4", "video/mp4", 100 * mb + 1);
        SharedItems.Plan plan = SharedItems.plan(null, List.of(ok, big));
        assertEquals(1, plan.files.size());
        assertEquals(List.of("v2.mp4"), plan.tooLarge);
        assertEquals(25 * mb, SharedItems.maxBytesFor(null));
    }

    /** 新网页让外壳自己上传：给 2 GB，什么类型都一样；网页给得再大也只到 2 GB */
    @Test
    public void theNewPageRaisesTheLimitToTwoGigabytes() {
        long gb = 1024L * 1024 * 1024;
        SharedItems.Candidate video = new SharedItems.Candidate("content://x/v", "KH总结1.0.mp4", "video/mp4", 2 * gb);
        SharedItems.Candidate zip = new SharedItems.Candidate("content://x/z", "big.zip", "application/zip", gb);
        SharedItems.Candidate huge = new SharedItems.Candidate("content://x/h", "huge.bin", null, 2 * gb + 1);
        SharedItems.Plan plan = SharedItems.plan(null, List.of(video, zip, huge), 2 * gb);
        assertEquals(2, plan.files.size());
        assertEquals(List.of("huge.bin"), plan.tooLarge);
        assertEquals(2 * gb, SharedItems.limitFor(null, 10 * gb));
        assertEquals(25L * 1024 * 1024, SharedItems.limitFor(null, 0));
    }

    @Test
    public void atMostTenFilesTheRestAreCounted() {
        List<SharedItems.Candidate> many = new ArrayList<>();
        for (int i = 0; i < 13; i++) {
            many.add(file("p" + i + ".jpg", 1));
        }
        SharedItems.Plan plan = SharedItems.plan(null, many);
        assertEquals(10, plan.files.size());
        assertEquals(3, plan.ignored);
    }

    @Test
    public void unknownSizeIsKeptAndCheckedWhileCopying() {
        SharedItems.Plan plan = SharedItems.plan(null, List.of(file("unknown.bin", -1)));
        assertEquals(1, plan.files.size());
    }

    @Test
    public void onlyAcceptsFilesOtherAppsHandOverThroughTheirOwnProvider() {
        assertTrue(SharedItems.safeSource("content", "com.google.android.apps.photos.contentprovider", "app.chat.mobile"));
        assertTrue(SharedItems.safeSource("CONTENT", "media", "app.chat.mobile"));
        // 恶意 App 可以「分享」我们自己的私有文件（Cookie 数据库等），我们的进程读得到，点一下发送就传到聊天里了
        assertFalse(SharedItems.safeSource("file", null, "app.chat.mobile"));
        assertFalse(SharedItems.safeSource("content", "app.chat.mobile.fileprovider", "app.chat.mobile"));
        assertFalse(SharedItems.safeSource("content", "APP.CHAT.MOBILE.FILEPROVIDER", "app.chat.mobile"));
        assertFalse(SharedItems.safeSource("content", "app.chat.mobile.dev.fileprovider", "app.chat.mobile.dev"));
        assertFalse(SharedItems.safeSource(null, null, "app.chat.mobile"));
        assertFalse(SharedItems.safeSource("content", null, "app.chat.mobile"));
    }
}
