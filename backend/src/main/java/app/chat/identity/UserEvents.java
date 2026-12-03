package app.chat.identity;

import java.util.UUID;

/** 账号模块发出的事件，别的模块（实时推送）监听。 */
public final class UserEvents {

    private UserEvents() {
    }

    /** 改了名字、语言或深浅色。nameChanged 为 true 时同事也要知道。 */
    public record ProfileChanged(UUID userId, String displayName, String locale, String theme, boolean nameChanged) {
    }
}
