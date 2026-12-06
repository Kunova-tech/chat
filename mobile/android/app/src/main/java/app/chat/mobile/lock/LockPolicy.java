package app.chat.mobile.lock;

/** 什么时候要先验证身份。纯计算，方便测试 */
public final class LockPolicy {

    private LockPolicy() {}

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
