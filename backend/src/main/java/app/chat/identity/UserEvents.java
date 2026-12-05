package app.chat.identity;

import java.util.UUID;

/** 账号模块发出的事件，别的模块（实时推送）监听。 */
public final class UserEvents {

    private UserEvents() {
    }

    /**
     * 改了名字（只有超级管理员能改）、语言、深浅色，或者换了、删了头像照片。
     * nameChanged 或 avatarChanged 为 true 时同事也要知道。avatarUrl 是现在的照片地址，没有照片时为 null。
     */
    public record ProfileChanged(UUID userId, String displayName, String locale, String theme, boolean nameChanged,
                                 String avatarUrl, boolean avatarChanged) {
    }

    /**
     * 这个人的访问被收回了：账号停用、超级管理员重发了临时密码、公司停用。
     * 发布前已经退出了他所有的登录会话；实时推送收到后马上关掉他开着的 WebSocket 连接。
     */
    public record AccessRevoked(UUID userId) {
    }
}
