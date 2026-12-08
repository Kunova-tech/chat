package app.chat.conversation.internal;

import java.time.Duration;
import java.time.Instant;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 消息发出后多久内还能编辑、撤回（chat.messages.*）。按服务器时间算，从消息的 created_at 起。
 * 设成 0 表示不限时。默认都是 24 小时（和钉钉、飞书一样）。
 */
@ConfigurationProperties("chat.messages")
record MessageProperties(Duration editWindow, Duration recallWindow) {

    static final Duration DEFAULT_WINDOW = Duration.ofHours(24);

    MessageProperties {
        editWindow = editWindow == null ? DEFAULT_WINDOW : editWindow;
        recallWindow = recallWindow == null ? DEFAULT_WINDOW : recallWindow;
    }

    /** 截止时间；不限时返回 null */
    static Instant deadline(Instant createdAt, Duration window) {
        return window.isZero() || window.isNegative() ? null : createdAt.plus(window);
    }
}
