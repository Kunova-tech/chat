package app.chat.mobile.gallery;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import org.junit.Test;

/** 原生相册面板：选上 / 取消、选不上的原因、第几个、拖动、百分比、时长、拍的和选的文件的 id */
public class SheetRulesTest {

    private static final long MB = 1024L * 1024;
    private static final SheetRules.Limits LIMITS =
        new SheetRules.Limits(2, 25 * MB, 100 * MB, new HashSet<>(Arrays.asList("video/mp4", "video/quicktime")));

    @Test
    public void tapSelectsAndTapAgainUnselects() {
        List<String> selected = new ArrayList<>();
        assertEquals(SheetRules.Notice.NONE, SheetRules.toggle(selected, "i1", MB, "image/jpeg", LIMITS));
        assertEquals(Arrays.asList("i1"), selected);
        assertEquals(SheetRules.Notice.NONE, SheetRules.toggle(selected, "i1", MB, "image/jpeg", LIMITS));
        assertTrue(selected.isEmpty());
    }

    @Test
    public void tooLargeUsesVideoLimitOnlyForBigVideoTypes() {
        List<String> selected = new ArrayList<>();
        assertEquals(SheetRules.Notice.TOO_LARGE, SheetRules.toggle(selected, "i1", 26 * MB, "image/jpeg", LIMITS));
        assertEquals(SheetRules.Notice.NONE, SheetRules.toggle(selected, "v1", 90 * MB, "video/mp4", LIMITS));
        // 类型带参数、大写也认
        assertEquals(100 * MB, SheetRules.maxBytes("Video/QuickTime; codecs=x", LIMITS));
        // 不在列表里的视频按文件算
        assertEquals(SheetRules.Notice.TOO_LARGE, SheetRules.toggle(selected, "v2", 30 * MB, "video/webm", LIMITS));
        assertEquals(Arrays.asList("v1"), selected);
    }

    @Test
    public void cannotPickMoreThanRoomButCanStillUnselect() {
        List<String> selected = new ArrayList<>();
        SheetRules.toggle(selected, "i1", 1, "image/png", LIMITS);
        SheetRules.toggle(selected, "i2", 1, "image/png", LIMITS);
        assertEquals(SheetRules.Notice.TOO_MANY, SheetRules.toggle(selected, "i3", 1, "image/png", LIMITS));
        assertEquals(SheetRules.Notice.NONE, SheetRules.toggle(selected, "i1", 1, "image/png", LIMITS));
        assertEquals(Arrays.asList("i2"), selected);
        // 输入框里已经满了：一个也选不了
        SheetRules.Limits full = new SheetRules.Limits(-3, 25 * MB, 100 * MB, null);
        assertEquals(0, full.room);
        assertEquals(SheetRules.Notice.TOO_MANY, SheetRules.toggle(new ArrayList<>(), "i1", 1, "image/png", full));
    }

    @Test
    public void orderIsPositionInSelection() {
        List<String> selected = new ArrayList<>(Arrays.asList("i5", "v2"));
        assertEquals(1, SheetRules.order(selected, "i5"));
        assertEquals(2, SheetRules.order(selected, "v2"));
        assertEquals(0, SheetRules.order(selected, "i9"));
    }

    @Test
    public void dragOnTitleExpandsCollapsesOrCloses() {
        assertEquals(1, SheetRules.afterDrag(-40, false));
        assertEquals(0, SheetRules.afterDrag(-40, true));
        assertEquals(0, SheetRules.afterDrag(20, false));
        assertEquals(-1, SheetRules.afterDrag(80, true));
        assertEquals(-2, SheetRules.afterDrag(80, false));
    }

    @Test
    public void percentIsClamped() {
        assertEquals(0, SheetRules.percent(-1));
        assertEquals(37, SheetRules.percent(0.372));
        assertEquals(100, SheetRules.percent(3));
        assertEquals(0, SheetRules.percent(Double.NaN));
    }

    @Test
    public void durationLikeTheWebPage() {
        assertEquals("0:00", SheetRules.duration(0));
        assertEquals("1:05", SheetRules.duration(65_000));
        assertEquals("12:30", SheetRules.duration(750_000));
        assertEquals("1:02:03", SheetRules.duration(3_723_000));
    }

    @Test
    public void pickedIdsAreSeparateFromGalleryIds() {
        assertEquals("p7", GalleryRules.pickedId(7));
        assertTrue(GalleryRules.isPickedId("p7"));
        assertFalse(GalleryRules.isPickedId("i7"));
        assertFalse(GalleryRules.isPickedId("p"));
        assertFalse(GalleryRules.isPickedId("p1/../x"));
        assertFalse(GalleryRules.isPickedId(null));
        // 相册的 id 规则不认它们
        assertEquals(null, GalleryRules.parse("p7"));
    }

    @Test
    public void onlyTheTopRightCornerIsTheCheckCircle() {
        // 一格 120px 宽、密度 2：右上角 96px 见方是圈
        assertTrue(SheetRules.onCheck(110, 10, 120, 2f));
        assertTrue(SheetRules.onCheck(24, 96, 120, 2f));
        // 左边、下面是看大图
        assertFalse(SheetRules.onCheck(10, 10, 120, 2f));
        assertFalse(SheetRules.onCheck(110, 100, 120, 2f));
    }
}
