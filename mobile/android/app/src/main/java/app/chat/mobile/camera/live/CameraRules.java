package app.chat.mobile.camera.live;

import java.util.Locale;

/**
 * 原生相机里不依赖安卓的规则（JUnit 测）。和网页的 chat/cameraZoom.ts、CameraDialog.tsx 一样的算法，两边一起改。
 */
public final class CameraRules {

    private CameraRules() {}

    /** 三个模式，底部从左到右的顺序（和网页一样） */
    public enum Mode { VIDEO, PHOTO, NOTE }

    /** 按住快门多久开始录像（拍照模式） */
    public static final long HOLD_MS = 300;
    /** 两次点画面隔多久以内算双击（换前后摄像头） */
    public static final long DOUBLE_TAP_MS = 320;
    /** 双击两下离多远以内（dp） */
    public static final float DOUBLE_TAP_SLOP_DP = 60;
    /** 按着快门拖不到这么远（dp）算点一下 */
    public static final float TAP_SLOP_DP = 10;
    /** 左右滑多远换模式（dp） */
    public static final float SWIPE_DP = 60;
    /** 视频最长 2 分钟，视频消息 60 秒 */
    public static final long MAX_VIDEO_MS = 120_000;
    public static final long MAX_NOTE_MS = 60_000;
    /** 视频消息不到 1 秒不发 */
    public static final long MIN_NOTE_MS = 1_000;
    /** 视频消息的大小（正方形）和码率：和网页的 ROUND_SIZE、ROUND_BITS 一样 */
    public static final int NOTE_SIZE = 480;
    public static final int NOTE_BITS = 1_000_000;

    /** 倍数夹在摄像头能做到的范围里 */
    public static float clamp(float zoom, float min, float max) {
        if (Float.isNaN(zoom)) return min;
        return Math.max(min, Math.min(max, zoom));
    }

    /**
     * 按着往上拖放大：拖满 span（屏幕高度的 45%）从起点倍数到最大；往下拖回去缩小（指数关系，慢慢变大，和网页一样）
     * dy 往上为正
     */
    public static float zoomForDrag(float start, float dy, float span, float min, float max) {
        if (span <= 0 || max <= min) return clamp(start, min, max);
        double ratio = Math.log(max / Math.max(start, 0.01f));
        double z = start * Math.exp(ratio * (dy / span));
        if (dy < 0) {
            // 往下拖：到 span 时回到最小
            double down = Math.log(Math.max(start, 0.01f) / min);
            z = start * Math.exp(down * (dy / span));
        }
        return clamp((float) z, min, max);
    }

    /** 两指捏合：倍数跟着两指距离的比例走 */
    public static float zoomForPinch(float start, float startDistance, float distance, float min, float max) {
        if (startDistance <= 0) return clamp(start, min, max);
        return clamp(start * distance / startDistance, min, max);
    }

    /** 「1×」按钮点一下：不到 2× 就到 2×（到不了就到最大），到了 2× 或以上回 1× */
    public static float nextPreset(float zoom, float min, float max) {
        float one = clamp(1f, min, max);
        if (zoom < 1.95f) return clamp(2f, min, max);
        return one;
    }

    /** 按钮、小胶囊上的倍数：整数写「2×」，不然一位小数「2.4×」；不到 1 的「0.5×」 */
    public static String zoomLabel(float zoom) {
        float rounded = Math.round(zoom * 10f) / 10f;
        if (Math.abs(rounded - Math.round(rounded)) < 0.001f) return Math.round(rounded) + "×";
        return String.format(Locale.ROOT, "%.1f×", rounded);
    }

    /** 是不是双击：上一次点的时间、位置（没有就传 -1） */
    public static boolean isDoubleTap(long lastAt, float lastX, float lastY, long at, float x, float y, float density) {
        if (lastAt < 0) return false;
        long gap = at - lastAt;
        if (gap < 0 || gap >= DOUBLE_TAP_MS) return false;
        return Math.hypot(x - lastX, y - lastY) < DOUBLE_TAP_SLOP_DP * density;
    }

    /** 左右滑换模式：往左滑换到右边那个，往右滑换到左边那个；到头了不动。返回新模式，不换返回 null */
    public static Mode swipe(Mode current, float dx, float dy, float density, boolean noteAvailable) {
        if (Math.abs(dx) < SWIPE_DP * density || Math.abs(dx) <= Math.abs(dy) * 1.5f) return null;
        Mode[] modes = noteAvailable ? Mode.values() : new Mode[] { Mode.VIDEO, Mode.PHOTO };
        int i = indexOf(modes, current) + (dx < 0 ? 1 : -1);
        return i >= 0 && i < modes.length ? modes[i] : null;
    }

    private static int indexOf(Mode[] modes, Mode m) {
        for (int i = 0; i < modes.length; i++) {
            if (modes[i] == m) return i;
        }
        return 0;
    }

    /** 计时：0:07、1:05 */
    public static String clock(long ms) {
        long s = Math.max(0, ms) / 1000;
        return String.format(Locale.ROOT, "%d:%02d", s / 60, s % 60);
    }

    /** 录到多久该自动停 */
    public static long maxMs(Mode mode) {
        return mode == Mode.NOTE ? MAX_NOTE_MS : MAX_VIDEO_MS;
    }

    /** 视频消息够不够长，能不能发 */
    public static boolean noteLongEnough(long ms) {
        return ms >= MIN_NOTE_MS;
    }

    /** 外圈进度 0–1 */
    public static float progress(long ms, Mode mode) {
        return Math.max(0f, Math.min(1f, ms / (float) maxMs(mode)));
    }
}
