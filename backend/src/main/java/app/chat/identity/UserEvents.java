package app.chat.identity;

import java.util.UUID;

/** 账号模块发出的事件，别的模块（实时推送）监听。 */
public final class UserEvents {

    private UserEvents() {
    }

    /**
     * 改了名字（只有管理员能改）、语言、深浅色，或者换了、删了头像照片。
     * 也包括资料卡上的部门、职位（管理员改）和电话（自己或管理员改）：这时 detailsChanged 为 true。
     * nameChanged、avatarChanged 或 detailsChanged 为 true 时同事也要知道。avatarUrl 是现在的照片地址，没有照片时为 null。
     */
    public record ProfileChanged(UUID userId, String displayName, String locale, String theme, boolean nameChanged,
                                 String avatarUrl, boolean avatarChanged, boolean detailsChanged) {
    }

    /**
     * 这个人的访问被收回了：账号停用、公司停用。
     * 发布前已经退出了他所有的登录会话；实时推送收到后马上关掉他开着的 WebSocket 连接。
     */
    public record AccessRevoked(UUID userId) {
    }

    /**
     * 管理员删除了这个员工（actorId 是管理员）。在删除的事务里同步发出：团队模块把他移出所有团队（频道跟着移），
     * 会话模块把他移出小群（群主自动转给别人）。私聊留着，对方还看得到以前的消息。
     * 之后照常发 AccessRevoked（退出登录、断开连接）。
     */
    public record UserDeleted(UUID userId, UUID actorId) {
    }
}
