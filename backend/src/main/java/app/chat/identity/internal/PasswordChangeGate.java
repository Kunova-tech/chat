package app.chat.identity.internal;

import app.chat.shared.web.ApiError;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Set;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.json.JsonMapper;

/**
 * 用临时密码登录的会话，改好自己的密码之前只能做下面这几件事，其余请求（包括 WebSocket 握手 /ws）一律 403
 * password_change_required。
 * 排在 Spring Security 的过滤器链（-100）后面：没登录的请求已经被它拦成 401，到这里的都过了登录和 CSRF 检查。
 * 不放在 shared/security 里注册，免得 shared 依赖 identity。
 */
@Component
@Order(0)
class PasswordChangeGate extends OncePerRequestFilter {

    /**
     * 「方法 路径」，路径要完全一样。
     * 退出平常到不了这里：Spring Security 的 LogoutFilter 在链里就处理完了。留着是以防以后退出改成走普通接口。
     */
    private static final Set<String> ALLOWED = Set.of(
        "GET /api/me",
        "POST /api/me/password/initial",
        "POST /api/me/consents",
        "POST /api/auth/logout",
        "GET /api/auth/csrf",
        "GET /api/privacy/policy");

    private final JsonMapper json;

    PasswordChangeGate(JsonMapper json) {
        this.json = json;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
        throws ServletException, IOException {
        if (!Sessions.mustChangePassword(request.getSession(false)) || ALLOWED.contains(key(request))) {
            chain.doFilter(request, response);
            return;
        }
        response.setStatus(HttpStatus.FORBIDDEN.value());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        json.writeValue(response.getOutputStream(),
            new ApiError("password_change_required", "Set your own password first"));
    }

    /** 用原始的请求路径（没解码）比较：写法稍有不同（比如编了码）就匹配不上，只会被挡，不会被放过。 */
    private static String key(HttpServletRequest request) {
        return request.getMethod() + " " + request.getRequestURI().substring(request.getContextPath().length());
    }
}
