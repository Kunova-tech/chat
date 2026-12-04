package app.chat.shared.security;

import java.util.UUID;

/**
 * 每个已登录的请求都问一次：这个账号现在还能用吗（账号没停用、公司没停用）。
 * 账号模块实现（查数据库），安全配置用它：不能用了就当没登录（见 SecurityConfig 里的 InactiveAccountFilter）。
 * 放在 shared 里，是为了 shared 不依赖 identity。
 */
public interface ActiveAccounts {

    boolean isActive(UUID userId);
}
