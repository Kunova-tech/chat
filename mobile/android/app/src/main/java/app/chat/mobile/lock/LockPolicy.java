package app.chat.mobile.lock;

/** 什么时候要先验证身份。纯计算，方便测试 */
public final class LockPolicy {

    /** 网页里点了拍照、选文件，外壳打开系统相机 / 选文件界面：之后这么久之内离开的才算是去了那里（打开失败时标记不会一直留着） */
    public static final long OWN_SCREEN_LAUNCH_WINDOW_MS = 5_000;
    /**
     * 拍照、选文件时在自己打开的界面里待不到这么久就回来，不算去了后台（设成「立即」也不锁）。
     * 时间短：在相机、选文件界面按 Home 走开的话，别人拿起手机能直接回到聊天，只留够拍一张、挑一个文件的时间
     */
    public static final long OWN_SCREEN_GRACE_MS = 3 * 60_000L;
    /** 录像：系统相机最多录 10 分钟，多给 1 分钟 */
    public static final long OWN_VIDEO_GRACE_MS = 11 * 60_000L;

    private LockPolicy() {}

    /** 切到后台的这一下是不是因为刚打开了自己的相机、选文件界面 */
    public static boolean leftForOwnScreen(long launchedAtMillis, long stoppedAtMillis) {
        return launchedAtMillis > 0 && stoppedAtMillis >= launchedAtMillis
            && stoppedAtMillis - launchedAtMillis <= OWN_SCREEN_LAUNCH_WINDOW_MS;
    }

    /**
     * 从自己打开的相机、选文件界面回来：不到 graceMillis（{@link #OWN_SCREEN_GRACE_MS} 或 {@link #OWN_VIDEO_GRACE_MS}）不锁，
     * 超过了照常按设置算。中间关过屏幕的不走这里（照常算后台）
     */
    public static boolean shouldLockAfterOwnScreen(
        boolean enabled, long backgroundedAtMillis, long nowMillis, int afterSeconds, long graceMillis) {
        if (backgroundedAtMillis > 0 && nowMillis >= backgroundedAtMillis && nowMillis - backgroundedAtMillis < graceMillis) {
            return false;
        }
        return shouldLock(enabled, backgroundedAtMillis, nowMillis, afterSeconds, false);
    }

    /**
     * @param backgroundedAtMillis 最近一次切到后台的时间，0 表示这次打开以来没去过后台
     * @param afterSeconds 在后台待多久以后要验证，0 是立即
     * @param coldStart App 刚启动（进程是新的）
     */
    public static boolean shouldLock(boolean enabled, long backgroundedAtMillis, long nowMillis, int afterSeconds, boolean coldStart) {
        if (!enabled) {
            return false;
        }
        if (coldStart) {
            return true;
        }
        if (backgroundedAtMillis <= 0) {
            return false;
        }
        // 手机时间被往回调了：算不清在后台多久，按要验证处理
        if (nowMillis < backgroundedAtMillis) {
            return true;
        }
        long away = nowMillis - backgroundedAtMillis;
        return afterSeconds == 0 ? away > 0 : away >= afterSeconds * 1000L;
    }
}
