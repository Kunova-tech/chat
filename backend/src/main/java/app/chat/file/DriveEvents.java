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

    /**
     * 有人在文件评论里 @ 了别人，或者回复了别人的评论（ADR-0029）。recipientIds 是要收到「动态」的人：
     * 被 @ 的、被回复的那条评论的作者（都能看到这个文件，不含写评论的人自己）。在写评论的事务里发出。
     */
    public record Commented(UUID itemId, UUID commentId, UUID authorId, List<UUID> recipientIds) {
    }
}
