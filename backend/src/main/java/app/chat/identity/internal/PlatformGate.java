package app.chat.identity.internal;

import app.chat.shared.security.CurrentUser;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * /api/platform/**（「公司」页）先过这道门：不是能用的超级管理员一律 404 not_found，
 * 在检查请求体之前就挡住，免得别人从 400 validation_failed 看出这些接口存在（和 AdminGate 一样）。
 * 没登录的请求已经被 Spring Security 拦成 401。接口里还会再查一次（AdminAccess.requirePlatformAdmin）。
 */
@Component
class PlatformGate implements WebMvcConfigurer {

    private final AdminAccess access;

    PlatformGate(AdminAccess access) {
        this.access = access;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                var auth = SecurityContextHolder.getContext().getAuthentication();
                if (auth == null || !(auth.getPrincipal() instanceof CurrentUser user)) {
                    throw AdminAccess.notFound();
                }
                access.requirePlatformAdmin(user.id());
                return true;
            }
        }).addPathPatterns("/api/platform/**");
    }
}
