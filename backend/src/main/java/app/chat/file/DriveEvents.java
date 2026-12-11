package app.chat.file;

import java.util.List;
import java.util.UUID;

/** 个人网盘发出的事件（ADR-0027）。 */
public final class DriveEvents {

    private DriveEvents() {
    }

    /**
     * 有人把网盘里的一项分享给了别人，并勾了「通知他们」。recipientIds 是这次新加进来的人
     * （部门、团队已经展开成人，不含分享的人自己，都是同一家公司的在职账号）。在分享的事务里发出，动态模块记一条。
     */
    public record Shared(UUID itemId, UUID sharerId, List<UUID> recipientIds) {
    }
}
