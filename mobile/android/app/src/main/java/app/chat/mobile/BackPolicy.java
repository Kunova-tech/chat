package app.chat.mobile;

/**
 * 系统返回键（锁屏、必须更新盖着时它们自己先处理）。纯计算，方便测试。
 * 网页在听 backButton 时交给网页：网页依次关菜单、关弹窗、回上一级，到了「聊天」首页再让外壳 minimize。
 * 网页没在听（还没加载好、断网页、旧网页）时：WebView 能后退就后退，不能就把 App 放到后台（不关掉，回来不用重新加载）。
 */
public final class BackPolicy {

    public enum Action {
        /** 告诉网页（backButton 事件） */
        WEB,
        /** WebView 后退一页 */
        HISTORY,
        /** 把 App 放到后台 */
        MINIMIZE,
    }

    private BackPolicy() {}

    public static Action decide(boolean webListening, boolean canGoBack) {
        if (webListening) {
            return Action.WEB;
        }
        return canGoBack ? Action.HISTORY : Action.MINIMIZE;
    }
}
