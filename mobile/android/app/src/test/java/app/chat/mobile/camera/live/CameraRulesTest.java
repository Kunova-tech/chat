package app.chat.mobile.camera.live;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import app.chat.mobile.camera.live.CameraRules.Mode;
import org.junit.Test;

public class CameraRulesTest {

    @Test
    public void dragUpZoomsInToTheMaxAndBackDownToTheMin() {
        assertEquals(1f, CameraRules.zoomForDrag(1f, 0f, 400f, 1f, 8f), 0.001f);
        assertEquals(8f, CameraRules.zoomForDrag(1f, 400f, 400f, 1f, 8f), 0.001f);
        float half = CameraRules.zoomForDrag(1f, 200f, 400f, 1f, 8f);
        assertTrue(half > 2.5f && half < 3.2f);
        // 从 4× 往下拖满：回到 1×；拖过头也不会小于最小
        assertEquals(1f, CameraRules.zoomForDrag(4f, -400f, 400f, 1f, 8f), 0.001f);
        assertEquals(1f, CameraRules.zoomForDrag(4f, -900f, 400f, 1f, 8f), 0.001f);
    }

    @Test
    public void pinchFollowsTheFingerDistance() {
        assertEquals(2f, CameraRules.zoomForPinch(1f, 100f, 200f, 1f, 8f), 0.001f);
        assertEquals(8f, CameraRules.zoomForPinch(4f, 100f, 900f, 1f, 8f), 0.001f);
        assertEquals(0.5f, CameraRules.zoomForPinch(1f, 200f, 50f, 0.5f, 8f), 0.001f);
    }

    @Test
    public void presetButtonGoesOneTwoOne() {
        assertEquals(2f, CameraRules.nextPreset(1f, 1f, 8f), 0.001f);
        assertEquals(1f, CameraRules.nextPreset(2f, 1f, 8f), 0.001f);
        assertEquals(1f, CameraRules.nextPreset(5f, 1f, 8f), 0.001f);
        // 广角：0.5× 点一下到 2×
        assertEquals(2f, CameraRules.nextPreset(0.5f, 0.5f, 8f), 0.001f);
        // 不能变焦的摄像头：一直 1×
        assertEquals(1f, CameraRules.nextPreset(1f, 1f, 1f), 0.001f);
    }

    @Test
    public void zoomLabels() {
        assertEquals("1×", CameraRules.zoomLabel(1f));
        assertEquals("2×", CameraRules.zoomLabel(2.01f));
        assertEquals("2.4×", CameraRules.zoomLabel(2.37f));
        assertEquals("0.5×", CameraRules.zoomLabel(0.5f));
    }

    @Test
    public void doubleTapIsTwoQuickTapsCloseTogether() {
        assertTrue(CameraRules.isDoubleTap(1000, 100, 100, 1200, 110, 105, 2f));
        assertFalse(CameraRules.isDoubleTap(1000, 100, 100, 1400, 100, 100, 2f));
        assertFalse(CameraRules.isDoubleTap(1000, 100, 100, 1100, 400, 100, 2f));
        assertFalse(CameraRules.isDoubleTap(-1, 0, 0, 1100, 0, 0, 2f));
    }

    @Test
    public void swipingSidewaysMovesBetweenModes() {
        // 往左滑：到右边那个
        assertEquals(Mode.PHOTO, CameraRules.swipe(Mode.VIDEO, -200, 10, 2f, true));
        assertEquals(Mode.NOTE, CameraRules.swipe(Mode.PHOTO, -200, 10, 2f, true));
        assertNull(CameraRules.swipe(Mode.NOTE, -200, 10, 2f, true));
        // 往右滑：到左边那个
        assertEquals(Mode.VIDEO, CameraRules.swipe(Mode.PHOTO, 200, 10, 2f, true));
        // 没有视频消息时拍照是最右边
        assertNull(CameraRules.swipe(Mode.PHOTO, -200, 10, 2f, false));
        // 太短、太斜不算
        assertNull(CameraRules.swipe(Mode.PHOTO, -50, 0, 2f, true));
        assertNull(CameraRules.swipe(Mode.PHOTO, -200, 180, 2f, true));
    }

    @Test
    public void timesAndLimits() {
        assertEquals("0:07", CameraRules.clock(7_400));
        assertEquals("1:05", CameraRules.clock(65_000));
        assertEquals(60_000, CameraRules.maxMs(Mode.NOTE));
        assertEquals(120_000, CameraRules.maxMs(Mode.VIDEO));
        assertFalse(CameraRules.noteLongEnough(800));
        assertTrue(CameraRules.noteLongEnough(1_000));
        assertEquals(0.5f, CameraRules.progress(30_000, Mode.NOTE), 0.001f);
        assertEquals(1f, CameraRules.progress(90_000, Mode.NOTE), 0.001f);
    }
}
