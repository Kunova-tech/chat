package app.chat.mobile;

import android.view.HapticFeedbackConstants;

/**
 * 网页要的「轻震」换成哪种系统触感（ChatShellPlugin.haptic）。不依赖安卓的运行环境，JUnit 能测。
 * 系统的触感常量编译时就写成数字了（旧系统上也能放心引用），但新的那几个只在新系统上有效果：旧系统退回到老的
 */
public final class HapticRules {
    private HapticRules() {}


    public static int feedbackFor(String kind, int sdk) {
        if ("ready".equals(kind)) {
            // 安卓 14 的「越过门槛」专门给下拉刷新这种手势用；安卓 11 有「确认」
            if (sdk >= 34) return HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE;
            if (sdk >= 30) return HapticFeedbackConstants.CONFIRM;
            return HapticFeedbackConstants.VIRTUAL_KEY;
        }
        // press，和不认识的：长按的感觉
        return HapticFeedbackConstants.LONG_PRESS;
    }
}
