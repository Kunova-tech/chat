package app.chat.shared.security;

import app.chat.shared.web.ApiError;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.web.authentication.logout.HttpStatusReturningLogoutSuccessHandler;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import tools.jackson.databind.json.JsonMapper;

/**
 * 登录状态存在 HttpOnly Cookie 对应的 Redis 会话里（ADR-0009）。
 * 写请求必须带 X-XSRF-TOKEN 请求头，值和 XSRF-TOKEN Cookie 相同。
 * 未登录、没权限都返回 JSON，不跳转登录页。
 */
@Configuration
public class SecurityConfig {

    private static final String[] PUBLIC_POST = {
        "/api/auth/login", "/api/auth/password/forgot", "/api/auth/password/reset",
        // 设密码链接：查链接还有没有效、设密码（不用登录，设好就登录）
        "/api/auth/password/set/check", "/api/auth/password/set",
        // LiveKit 服务器发来的通话事件：不登录，靠请求里的签名认（通话模块检查）
        "/api/livekit/webhook",
        // 在线编辑的文档服务器报告文件改好了：不登录，靠签名认（文件模块检查，ADR-0039）
        "/api/office/callback",
    };

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, JsonMapper json, ActiveAccounts activeAccounts)
        throws Exception {
        http
            // 每个已登录的请求查一次账号还能不能用，不能用就当没登录（停用以后马上退出，不靠删会话这一步）
            .addFilterBefore(new InactiveAccountFilter(activeAccounts), AnonymousAuthenticationFilter.class)
            .authorizeHttpRequests(auth -> auth
                .requestMatchers("/actuator/health", "/actuator/health/**", "/error").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/auth/csrf", "/api/privacy/policy", "/api/office/file").permitAll()
                .requestMatchers(HttpMethod.POST, PUBLIC_POST).permitAll()
                .anyRequest().authenticated())
            .csrf(csrf -> csrf
                .csrfTokenRepository(CookieCsrfTokenRepository.withHttpOnlyFalse())
                // LiveKit、文档服务器的请求不是浏览器发的，没有 Cookie，也就没有防伪令牌
                .ignoringRequestMatchers("/api/livekit/webhook", "/api/office/callback")
                // 前端把 Cookie 原样放进请求头，所以用不做 XOR 编码的处理器
                .csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler()))
            .securityContext(context -> context.securityContextRepository(securityContextRepository()))
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED))
            // 未登录的请求不建会话（不然匿名请求会在 Redis 里堆满空会话）
            .requestCache(cache -> cache.disable())
            .logout(logout -> logout
                .logoutUrl("/api/auth/logout")
                .logoutSuccessHandler(new HttpStatusReturningLogoutSuccessHandler(HttpStatus.NO_CONTENT)))
            .exceptionHandling(errors -> errors
                .authenticationEntryPoint((request, response, e) -> {
                    response.setStatus(HttpStatus.UNAUTHORIZED.value());
                    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                    json.writeValue(response.getOutputStream(),
                        new ApiError("unauthenticated", "Sign in first"));
                })
                .accessDeniedHandler((request, response, e) -> {
                    response.setStatus(HttpStatus.FORBIDDEN.value());
                    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                    var error = e instanceof CsrfException
                        ? new ApiError("csrf_invalid", "Missing or wrong X-XSRF-TOKEN header")
                        : new ApiError("forbidden", "Not allowed");
                    json.writeValue(response.getOutputStream(), error);
                }))
            .httpBasic(AbstractHttpConfigurer::disable)
            .formLogin(AbstractHttpConfigurer::disable);
        return http.build();
    }

    @Bean
    SecurityContextRepository securityContextRepository() {
        return new HttpSessionSecurityContextRepository();
    }

    /** Argon2id，参数用 Spring Security 推荐的默认值（16 MB 内存、2 轮）。 */
    @Bean
    PasswordEncoder passwordEncoder() {
        return Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8();
    }
}
