package app.chat.mobile.sound;

import android.media.AudioManager;

/**
 * 界面音（下拉刷新松手的「啵」）什么时候响。不依赖安卓的运行环境，JUnit 能测。
 * 跟手机的铃声走（用户的规矩，0.13.6）：响铃模式才响；静音、振动都不响；铃声音量调到 0 也不响
 */
public final class UiSoundRules {
    private UiSoundRules() {}

    public static boolean shouldPlay(int ringerMode, int ringVolume) {
        return ringerMode == AudioManager.RINGER_MODE_NORMAL && ringVolume > 0;
    }

    /** 网页给的名字 → 安装包里的声音（res/raw）。不认识的返回 null */
    public static String rawName(String name) {
        return "refresh".equals(name) ? "ui_refresh" : null;
    }
}
