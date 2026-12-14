package app.chat.mobile.compress;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 外壳压视频：什么时候压、压成什么样、多久算太慢、压完够不够小（和网页 chat/videoCompress.test.ts 对得上） */
public class CompressRulesTest {

    private static final long MB = 1024 * 1024;

    private static CompressRules.Info info(int width, int height, double durationSec, double fps, String audio) {
        return new CompressRules.Info(width, height, durationSec, fps, audio);
    }

    /** iPhone、安卓旗舰常见的 1080p 横拍，30 秒，30 帧，AAC 声音 */
    private static CompressRules.Info hd() {
        return info(1920, 1080, 30, 30, CompressRules.AAC);
    }

    @Test
    public void onlyVideosOver8MbAreTried() {
        assertTrue(CompressRules.worthTrying("video/mp4", 9 * MB));
        assertTrue(CompressRules.worthTrying("video/quicktime", 500 * MB));
        assertFalse(CompressRules.worthTrying("video/mp4", 8 * MB));
        assertFalse(CompressRules.worthTrying("image/jpeg", 50 * MB));
        assertFalse(CompressRules.worthTrying("application/pdf", 50 * MB));
        assertFalse(CompressRules.worthTrying(null, 50 * MB));
    }

    @Test
    public void a1080pVideoShrinksTo720pKeepingAacAudio() {
        // 30 秒 60 MB ≈ 16 Mbps
        CompressRules.Plan plan = CompressRules.plan(60 * MB, hd());
        assertNotNull(plan);
        assertEquals(720, plan.shortSide);
        assertFalse(plan.capFrameRate);
        assertEquals("copy", plan.audio);
    }

    @Test
    public void portraitAnd4kShrinkByTheShortSide() {
        // 竖拍（宽高按存的样子给，旋转不管）：短边还是 720，竖的还是竖的
        assertEquals(720, CompressRules.plan(60 * MB, info(1080, 1920, 30, 30, CompressRules.AAC)).shortSide);
        assertEquals(720, CompressRules.plan(200 * MB, info(3840, 2160, 30, 30, CompressRules.AAC)).shortSide);
        // 4:3 的长边 1440 → 1280，短边 960
        assertEquals(960, CompressRules.plan(60 * MB, info(1440, 1080, 30, 30, null)).shortSide);
        // 短边是双数（编码器要求）
        assertEquals(0, CompressRules.scaledShortSide(1921, 1081) % 2);
    }

    @Test
    public void highFrameRatesDropTo30AndOtherAudioIsReEncoded() {
        CompressRules.Plan plan = CompressRules.plan(60 * MB, info(1920, 1080, 30, 59.94, "audio/opus"));
        assertTrue(plan.capFrameRate);
        assertEquals("encode", plan.audio);
        CompressRules.Plan quiet = CompressRules.plan(60 * MB, info(1920, 1080, 30, 30.2, null));
        assertFalse(quiet.capFrameRate);
        assertNull(quiet.audio);
        // 帧率读不出来（0）：不降帧
        assertFalse(CompressRules.plan(60 * MB, info(1920, 1080, 30, 0, null)).capFrameRate);
    }

    @Test
    public void a720pVideoWithAHighBitrateIsReEncodedWithoutResizing() {
        // 30 秒 40 MB ≈ 11 Mbps
        CompressRules.Plan plan = CompressRules.plan(40 * MB, info(1280, 720, 30, 30, CompressRules.AAC));
        assertNotNull(plan);
        assertEquals(0, plan.shortSide);
    }

    @Test
    public void skipsVideosThatAreAlreadySmallEnough() {
        // 相机录的 720p，约 1.3 Mbps
        assertNull(CompressRules.plan(10 * MB, info(1280, 720, 60, 30, CompressRules.AAC)));
        // 1080p 但码率只有约 3 Mbps：压完省不到两成
        assertNull(CompressRules.plan(11 * MB, hd()));
    }

    @Test
    public void skipsVideosWithNoDurationOddSizesOrLongerThan20Minutes() {
        assertNull(CompressRules.plan(60 * MB, null));
        assertNull(CompressRules.plan(60 * MB, info(1920, 1080, 0, 30, null)));
        assertNull(CompressRules.plan(60 * MB, info(1920, 1080, Double.NaN, 30, null)));
        assertNull(CompressRules.plan(60 * MB, info(0, 1080, 30, 30, null)));
        assertNull(CompressRules.plan(3000 * MB, info(1920, 1080, 21 * 60, 30, null)));
    }

    @Test
    public void waitsThreeTimesTheLengthAtLeastOneMinute() {
        assertEquals(60_000, CompressRules.timeoutMs(5));
        assertEquals(180_000, CompressRules.timeoutMs(60));
        // 超时了
        assertTrue(CompressRules.tooSlow(180_001, 0.9, 180_000));
        // 10 秒内不估算
        assertFalse(CompressRules.tooSlow(9_000, 0.01, 60_000));
        // 20 秒才 10%：照这个速度要 200 秒，超过 180 秒，放弃
        assertTrue(CompressRules.tooSlow(20_000, 0.1, 180_000));
        // 20 秒 20%：100 秒，来得及
        assertFalse(CompressRules.tooSlow(20_000, 0.2, 180_000));
        // 还没有进度：等到超时
        assertFalse(CompressRules.tooSlow(30_000, 0, 180_000));
    }

    @Test
    public void usesTheResultOnlyWhenItIsAtLeast20PercentSmaller() {
        assertTrue(CompressRules.smallEnough(100 * MB, 80 * MB));
        assertTrue(CompressRules.smallEnough(100 * MB, 20 * MB));
        assertFalse(CompressRules.smallEnough(100 * MB, 81 * MB));
        assertFalse(CompressRules.smallEnough(100 * MB, 120 * MB));
        assertFalse(CompressRules.smallEnough(100 * MB, 0));
    }

    @Test
    public void namesEndInMp4() {
        assertEquals("IMG_0001.mp4", CompressRules.mp4Name("IMG_0001.MOV"));
        assertEquals("trip.mp4", CompressRules.mp4Name("trip.mp4"));
        assertEquals("KH总结1.0.mp4", CompressRules.mp4Name("KH总结1.0.webm"));
        assertEquals("video.mp4", CompressRules.mp4Name(".mov"));
        assertEquals("video.mp4", CompressRules.mp4Name(null));
        assertEquals("clip.mp4", CompressRules.mp4Name("clip"));
    }

    @Test
    public void compressedIdsAreUuidsOnly() {
        assertTrue(CompressRules.isSafeId("0b6f3f5e-8f0a-4c1e-9d55-2f3c1a7b9e10"));
        assertFalse(CompressRules.isSafeId("../../shared_prefs/x"));
        assertFalse(CompressRules.isSafeId(null));
    }

    @Test
    public void oddFrameRatesAndAudioTypesAreCleanedUp() {
        assertEquals(0, CompressRules.fps(-1), 0);
        assertEquals(0, CompressRules.fps(5000), 0);
        assertEquals(29.97, CompressRules.fps(29.97), 0.001);
        assertEquals(CompressRules.AAC, CompressRules.audioMime("audio/MP4A-LATM"));
        assertNull(CompressRules.audioMime(null));
    }
}
