package app.chat.mobile.sound;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.SoundPool;
import java.util.HashMap;
import java.util.Map;

/**
 * App 自己放的界面音（ChatShellPlugin.playUiSound）。网页自己放的声音走「媒体音量」，手机调了静音也照响；
 * 这里按「通知」的用途放：跟着铃声 / 通知音量，静音、振动、勿扰时不响（UiSoundRules）。
 * 声音文件在 res/raw（frontend/scripts/make-sounds.mjs 生成，和网页的 public/sounds 同一份）
 */
public final class UiSounds {
    private static SoundPool pool;
    private static final Map<String, Integer> loaded = new HashMap<>();
    private static final Map<Integer, Boolean> ready = new HashMap<>();

    private UiSounds() {}

    /** App 启动时先载好，第一次松手就能马上响 */
    public static synchronized void preload(Context context) {
        if (pool != null) return;
        AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        pool = new SoundPool.Builder().setMaxStreams(2).setAudioAttributes(attributes).build();
        pool.setOnLoadCompleteListener((p, id, status) -> {
            synchronized (UiSounds.class) {
                ready.put(id, status == 0);
            }
        });
        load(context, "refresh");
    }

    private static void load(Context context, String name) {
        String raw = UiSoundRules.rawName(name);
        if (raw == null) return;
        int res = context.getResources().getIdentifier(raw, "raw", context.getPackageName());
        if (res != 0) loaded.put(name, pool.load(context, res, 1));
    }

    /** 放一下。返回 false：手机静音 / 振动 / 铃声为 0，或者声音还没载好、不认识 */
    public static synchronized boolean play(Context context, String name) {
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio == null || !UiSoundRules.shouldPlay(audio.getRingerMode(), audio.getStreamVolume(AudioManager.STREAM_RING))) {
            return false;
        }
        preload(context);
        Integer id = loaded.get(name);
        if (id == null || !Boolean.TRUE.equals(ready.get(id))) return false;
        return pool.play(id, 1f, 1f, 1, 0, 1f) != 0;
    }
}
