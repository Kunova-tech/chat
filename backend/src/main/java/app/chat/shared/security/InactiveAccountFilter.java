package app.chat.shared.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * 每个带着登录会话的请求（包括 WebSocket 握手 /ws）都查一次账号还能不能用（ActiveAccounts，按主键查一行）。
 * 不能用了（账号停用、公司停用）：作废这个会话、清掉登录身份，请求接着往下走就是没登录的样子——
 * 要登录的接口由 Spring Security 回 401 unauthenticated，公开的接口（比如另一个人在这台电脑上登录）照常处理。
 * 停用时本来就会退出他所有的会话（AccessRevoker），这里兜底：删会话失败、或者有个登录请求在退出之后才把会话存进 Redis，
 * 这个会话也用不了，不会再撑 30 天。
 * 放在 Spring Security 的过滤器链里、匿名身份之前（SecurityConfig 注册），不注册成单独的 Servlet 过滤器。
 */
public class InactiveAccountFilter extends OncePerRequestFilter {

    private final ActiveAccounts accounts;

    public InactiveAccountFilter(ActiveAccounts accounts) {
        this.accounts = accounts;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
        throws ServletException, IOException {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof CurrentUser user && !accounts.isActive(user.id())) {
            SecurityContextHolder.clearContext();
            var session = request.getSession(false);
            if (session != null) {
                try {
                    session.invalidate();
                } catch (IllegalStateException e) {
                    // 已经被作废了（比如同时来的另一个请求），当作没登录就行
                }
            }
        }
        chain.doFilter(request, response);
    }
}
