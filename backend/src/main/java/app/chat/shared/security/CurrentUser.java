package app.chat.shared.security;

import java.io.Serializable;
import java.util.UUID;
import org.springframework.security.core.AuthenticatedPrincipal;

/**
 * 存在会话里的登录身份，只放用户 ID，别的信息每次从数据库读，避免会话里的数据过期。
 * getName() 返回 ID，Spring Session 用它按用户索引会话（改密码时退出其他设备）。
 */
public record CurrentUser(UUID id) implements AuthenticatedPrincipal, Serializable {

    @Override
    public String getName() {
        return id.toString();
    }
}
