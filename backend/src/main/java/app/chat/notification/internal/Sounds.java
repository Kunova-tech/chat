package app.chat.notification.internal;

import java.util.Set;

/**
 * 声音设置，跟着账号走。message：消息提示音；call：来电铃声。off 是不响。
 * 声音文件在前端 public/sounds/（由 scripts/make-sounds.mjs 生成），名字和这里一样。
 */
record Sounds(String message, String call) {

    static final String OFF = "off";
    static final Set<String> MESSAGE = Set.of(OFF, "chime", "drop", "tap");
    static final Set<String> CALL = Set.of(OFF, "classic", "soft", "bright");
    static final Sounds DEFAULT = new Sounds("chime", "classic");

    Sounds {
        // 库里有不认识的值（比如以后删掉了某个声音）就用默认的
        message = MESSAGE.contains(message) ? message : DEFAULT.message;
        call = CALL.contains(call) ? call : DEFAULT.call;
    }

    boolean callSilent() {
        return OFF.equals(call);
    }
}
