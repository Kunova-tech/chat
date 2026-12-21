package app.chat.identity;

import java.util.List;
import java.util.UUID;

/** 账号模块发出的事件，别的模块（实时推送）监听。 */
public final class UserEvents {

    private UserEvents() {
    }

    /**
     * 改了名字（只有管理员能改）、语言、深浅色，或者换了、删了头像照片。
     * 也包括资料卡上的部门（管理员改）和电话（自己或管理员改）：这时 detailsChanged 为 true。
     * nameChanged、avatarChanged 或 detailsChanged 为 true 时同事也要知道。avatarUrl 是现在的照片地址，没有照片时为 null。
     */
    public record ProfileChanged(UUID userId, String displayName, String locale, String theme, boolean nameChanged,
                                 String avatarUrl, boolean avatarChanged, boolean detailsChanged) {
    }

    /**
     * 管理员改了这个人的部门（「部门」页的加人、移到，员工详情改部门，添加员工时填了部门）。
     * 在改部门的事务里同步发出：会话模块按部门频道把他加进新部门的频道（和它的团队）、移出旧部门的频道。
     * fromDepartmentId / toDepartmentId 为 null 是没有部门；actorId 是管理员。
     */
    public record DepartmentChanged(UUID userId, UUID fromDepartmentId, UUID toDepartmentId, UUID actorId) {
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

    /**
     * 超级管理员要永久删除一家（已经停用的）公司（ADR-0025）。在删除的事务里同步发出，这时账号还在库里：
     * 团队模块删掉这家公司的团队（照常发 TeamDeleted，频道、文件跟着走），会话模块删掉这些人的私聊、小群和贴纸，
     * 文件模块记下他们上传的文件（事务提交后从磁盘删），通话模块删掉他们的通话记录。
     * 之后账号模块删掉这些账号和公司本身。userIds 是这家公司所有的账号（包括停用的、已删除的）。
     */
    public record CompanyDeleting(UUID companyId, List<UUID> userIds) {
    }
}
