package app.chat.identity;

import java.util.List;
import java.util.UUID;

/** 「更新内容」发出的事件，通知模块监听。 */
public final class ReleaseEvents {

    private ReleaseEvents() {
    }

    /** 发布了一版：弹通知。recipientIds 是所有公司里能登录的人（包括发布的人自己）。 */
    public record Published(UUID releaseId, List<UUID> recipientIds) {
    }

    /** 发布、改字、删除（所有人），或者自己读了（只有自己）：开着的页面重新拉一次铃铛里的列表。 */
    public record Changed(List<UUID> recipientIds) {
    }
}
