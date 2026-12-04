package app.chat.identity.internal;

import app.chat.shared.security.CurrentUser;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.UUID;
import java.util.function.Consumer;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * /api/admin/** 和 /api/platform/** 先过这道门：不是能用的超级管理员（平台后台：不是平台管理员）一律 404 not_found，
 * 在检查请求体之前就挡住，免得别人从 400 validation_failed 看出这些接口存在。没登录的请求已经被 Spring Security 拦成 401。
 * 接口里还会再查一次（AdminAccess.requireSuperadmin 拿公司 id，平台后台 requirePlatformAdmin）。
 */
@Component
class AdminGate implements WebMvcConfigurer {

    private final AdminAccess access;

    AdminGate(AdminAccess access) {
        this.access = access;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(gate(access::requireSuperadmin)).addPathPatterns("/api/admin/**");
        registry.addInterceptor(gate(access::requirePlatformAdmin)).addPathPatterns("/api/platform/**");
    }

    /** 当前登录的人过不了 check（check 抛 404）就不往下走。 */
    private static HandlerInterceptor gate(Consumer<UUID> check) {
        return new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                var auth = SecurityContextHolder.getContext().getAuthentication();
                if (auth == null || !(auth.getPrincipal() instanceof CurrentUser user)) {
                    throw AdminAccess.notFound();
                }
                check.accept(user.id());
                return true;
            }
        };
    }
}
