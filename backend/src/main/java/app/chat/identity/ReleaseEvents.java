package app.chat.identity;

import java.util.List;
import java.util.UUID;

/** 「更新内容」发出的事件，动态模块监听。 */
public final class ReleaseEvents {

    private ReleaseEvents() {
    }

    /** 发布了一版。recipientIds 是所有公司里能登录的人（包括发布的人自己）。 */
    public record Published(UUID releaseId, List<UUID> recipientIds) {
    }
}
