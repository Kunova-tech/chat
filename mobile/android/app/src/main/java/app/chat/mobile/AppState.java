package app.chat.mobile;

/** App 是不是在前台（有窗口在看）：在前台时新消息不弹通知，页面里已经能看到 */
public final class AppState {

    private static volatile boolean foreground;

    private AppState() {
    }

    public static boolean isForeground() {
        return foreground;
    }

    static void setForeground(boolean value) {
        foreground = value;
    }
}
