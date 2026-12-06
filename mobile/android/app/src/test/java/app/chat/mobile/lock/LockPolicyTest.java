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
    public void neverWentToTheBackgroundDoesNotLock() {
        // 没有记过后台时间（0）又不是冷启动：比如锁屏验证完回来
        assertFalse(LockPolicy.shouldLock(true, 0, NOW, 60, false));
    }
}
