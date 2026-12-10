package app.chat.mobile.lock;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** 什么时候要先验证身份：冷启动，或者在后台待够了设定的时间 */
public class LockPolicyTest {

    private static final long NOW = 1_000_000_000L;

    @Test
    public void offNeverLocks() {
        assertFalse(LockPolicy.shouldLock(false, 0, NOW, 60, true));
        assertFalse(LockPolicy.shouldLock(false, NOW - 3_600_000, NOW, 0, false));
    }

    @Test
    public void coldStartLocksWhenOn() {
        assertTrue(LockPolicy.shouldLock(true, 0, NOW, 900, true));
    }

    @Test
    public void backgroundShorterThanTheSettingDoesNotLock() {
        assertFalse(LockPolicy.shouldLock(true, NOW - 59_000, NOW, 60, false));
    }

    @Test
    public void backgroundAsLongAsTheSettingLocks() {
        assertTrue(LockPolicy.shouldLock(true, NOW - 60_000, NOW, 60, false));
    }

    @Test
    public void immediatelyLocksAfterAnySecondInTheBackground() {
        assertTrue(LockPolicy.shouldLock(true, NOW - 1_000, NOW, 0, false));
    }

    @Test
    public void clockTurnedBackLocks() {
        assertTrue(LockPolicy.shouldLock(true, NOW + 5_000, NOW, 900, false));
    }

    @Test
    public void comingBackFromOurOwnCameraDoesNotLockEvenWhenImmediate() {
        assertTrue(LockPolicy.leftForOwnScreen(NOW - 800, NOW));
        assertFalse(LockPolicy.shouldLockAfterOwnScreen(true, NOW - 120_000, NOW, 0, LockPolicy.OWN_SCREEN_GRACE_MS));
    }

    @Test
    public void ownCameraOpenedLongBeforeLeavingDoesNotCount() {
        // 点了拍照但没跳走（相机打不开），过了一会儿才按 Home：照常算后台
        assertFalse(LockPolicy.leftForOwnScreen(NOW - 60_000, NOW));
        assertFalse(LockPolicy.leftForOwnScreen(0, NOW));
    }

    @Test
    public void stayingAwayInTheCameraTooLongLocksAsUsual() {
        long away = LockPolicy.OWN_SCREEN_GRACE_MS;
        assertTrue(LockPolicy.shouldLockAfterOwnScreen(true, NOW - away, NOW, 0, LockPolicy.OWN_SCREEN_GRACE_MS));
        assertFalse(LockPolicy.shouldLockAfterOwnScreen(false, NOW - away, NOW, 0, LockPolicy.OWN_SCREEN_GRACE_MS));
    }

    @Test
    public void photoGraceIsShortVideoGraceCoversARecording() {
        long fiveMinutes = 5 * 60_000L;
        // 拍照、选文件离开 5 分钟：照常锁（可能是在选文件界面按 Home 走开了）
        assertTrue(LockPolicy.shouldLockAfterOwnScreen(true, NOW - fiveMinutes, NOW, 0, LockPolicy.OWN_SCREEN_GRACE_MS));
        // 录像录了 5 分钟：不锁
        assertFalse(LockPolicy.shouldLockAfterOwnScreen(true, NOW - fiveMinutes, NOW, 0, LockPolicy.OWN_VIDEO_GRACE_MS));
        assertTrue(LockPolicy.OWN_SCREEN_GRACE_MS < LockPolicy.OWN_VIDEO_GRACE_MS);
    }

    @Test
    public void neverWentToTheBackgroundDoesNotLock() {
        // 没有记过后台时间（0）又不是冷启动：比如锁屏验证完回来
        assertFalse(LockPolicy.shouldLock(true, 0, NOW, 60, false));
    }
}
