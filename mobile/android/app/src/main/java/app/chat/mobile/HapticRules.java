package app.chat.mobile;

/**
 * 网页要的「轻震」震多久（ChatShellPlugin.haptic）。不依赖安卓的运行环境，JUnit 能测。
 * 0.13.6 起直接让马达震（Vibrator），不用系统的「触摸反馈」：很多手机（三星、小米……）那个开关默认关着或者很弱，
 * 0.13.5 用它，用户手里的安卓一点都不震
 */
public final class HapticRules {
    private HapticRules() {}

    /** ready：下拉刷新拉够了、划过回复的门槛，轻一点；press 和不认识的：长按拿起、选中，重一点 */
    public static long millisFor(String kind) {
        return "ready".equals(kind) ? 25 : 40;
    }
}
