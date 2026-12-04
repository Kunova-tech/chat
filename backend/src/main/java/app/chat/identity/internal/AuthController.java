package app.chat.identity.internal;

import app.chat.identity.internal.Dtos.ForgotPasswordRequest;
import app.chat.identity.internal.Dtos.LoginRequest;
import app.chat.identity.internal.Dtos.Me;
import app.chat.identity.internal.Dtos.PolicyResponse;
import app.chat.identity.internal.Dtos.ResetPasswordRequest;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import app.chat.shared.web.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 登录、找回密码。新人不能自己注册，要在 /join/{公司ID} 申请（CompanyController）。 */
@RestController
class AuthController {

    private final AccountService accounts;
    private final LoginThrottle throttle;
    private final Sessions sessions;

    AuthController(AccountService accounts, LoginThrottle throttle, Sessions sessions) {
        this.accounts = accounts;
        this.throttle = throttle;
        this.sessions = sessions;
    }

    /** 读取令牌会让 Spring Security 写出 XSRF-TOKEN Cookie。 */
    @GetMapping("/api/auth/csrf")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void csrf(CsrfToken token) {
        token.getToken();
    }

    @GetMapping("/api/privacy/policy")
    PolicyResponse policy() {
        return new PolicyResponse(accounts.policyVersion());
    }

    /** 用「用户名@公司ID」登录（老账号用邮箱）。只有 invalid_credentials 算一次失败，临时密码过期不算。 */
    @PostMapping("/api/auth/login")
    Me login(@Valid @RequestBody LoginRequest body, HttpServletRequest request, HttpServletResponse response) {
        var login = AccountService.normalizeLogin(body.username());
        var ip = request.getRemoteAddr();
        throttle.checkLogin(login, ip);
        UserRow user;
        try {
            user = accounts.checkLogin(login, body.password());
        } catch (ApiException e) {
            if ("invalid_credentials".equals(e.code())) {
                throttle.loginFailed(login, ip);
            }
            throw e;
        }
        throttle.loginSucceeded(login);
        sessions.signIn(request, response, user.id(), user.mustChangePassword());
        return accounts.me(user.id());
    }

    @PostMapping("/api/auth/password/forgot")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void forgot(@Valid @RequestBody ForgotPasswordRequest body, HttpServletRequest request) {
        throttle.checkForgot(AccountService.normalizeLogin(body.username()), request.getRemoteAddr());
        accounts.forgotPassword(body.username());
    }

    @PostMapping("/api/auth/password/reset")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void reset(@Valid @RequestBody ResetPasswordRequest body) {
        var user = accounts.resetPassword(body.token(), body.password());
        sessions.signOutEverywhere(user.id(), null);
        throttle.loginSucceeded(accounts.loginName(user));
    }
}
