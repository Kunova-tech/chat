package app.chat.identity.internal;

import app.chat.identity.internal.Dtos.ForgotPasswordRequest;
import app.chat.identity.internal.Dtos.LoginRequest;
import app.chat.identity.internal.Dtos.Me;
import app.chat.identity.internal.Dtos.PolicyResponse;
import app.chat.identity.internal.Dtos.ResetPasswordRequest;
import app.chat.identity.internal.Dtos.SetPasswordCheckRequest;
import app.chat.identity.internal.Dtos.SetPasswordLink;
import app.chat.identity.internal.Dtos.SetPasswordRequest;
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

/**
 * 登录（邮箱 + 密码）、找回密码、设密码链接。新人不能自己注册也不能申请，由管理员在员工页添加（AdminService.addEmployee），
 * 邮件里是临时密码；用它登录以后先换成自己的密码（PasswordChangeGate、MeController.setInitialPassword）。
 */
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

    /** 用邮箱登录（大小写、前后空格不算）。只有 invalid_credentials 算一次失败，按规范化以后的邮箱和 IP 计数。 */
    @PostMapping("/api/auth/login")
    Me login(@Valid @RequestBody LoginRequest body, HttpServletRequest request, HttpServletResponse response) {
        var email = AccountService.normalizeEmail(body.email());
        var ip = request.getRemoteAddr();
        throttle.checkLogin(email, ip);
        UserRow user;
        try {
            user = accounts.checkLogin(email, body.password());
        } catch (ApiException e) {
            if ("invalid_credentials".equals(e.code())) {
                throttle.loginFailed(email, ip);
            }
            throw e;
        }
        throttle.loginSucceeded(email);
        sessions.signIn(request, response, user.id(), user.mustChangePassword());
        return accounts.me(user.id());
    }

    @PostMapping("/api/auth/password/forgot")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void forgot(@Valid @RequestBody ForgotPasswordRequest body, HttpServletRequest request) {
        throttle.checkForgot(AccountService.normalizeEmail(body.email()), request.getRemoteAddr());
        accounts.forgotPassword(body.email());
    }

    @PostMapping("/api/auth/password/reset")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void reset(@Valid @RequestBody ResetPasswordRequest body) {
        var user = accounts.resetPassword(body.token(), body.password());
        sessions.signOutEverywhere(user.id(), null);
        throttle.loginSucceeded(AccountService.normalizeEmail(user.email()));
    }

    /** 打开设密码链接：还有效就返回真名，不会用掉链接（邮箱的安全扫描先打开一次也没关系）。 */
    @PostMapping("/api/auth/password/set/check")
    SetPasswordLink checkSetPassword(@Valid @RequestBody SetPasswordCheckRequest body, HttpServletRequest request) {
        var ip = request.getRemoteAddr();
        throttle.checkLinkAttempt(ip);
        try {
            return new SetPasswordLink(accounts.setupLinkName(body.token()));
        } catch (ApiException e) {
            linkFailed(e, ip);
            throw e;
        }
    }

    /**
     * 用设密码链接设密码：链接这时才用掉。他别的设备都退出（和重设密码一样），然后这台直接登录。
     * 这台浏览器原来登录着别人也没关系：换一个新的会话 ID，登录的就是他。
     */
    @PostMapping("/api/auth/password/set")
    Me setPassword(@Valid @RequestBody SetPasswordRequest body, HttpServletRequest request,
                   HttpServletResponse response) {
        var ip = request.getRemoteAddr();
        throttle.checkLinkAttempt(ip);
        UserRow user;
        try {
            user = accounts.setPasswordWithLink(body.token(), body.password());
        } catch (ApiException e) {
            linkFailed(e, ip);
            throw e;
        }
        sessions.signOutEverywhere(user.id(), null);
        sessions.signIn(request, response, user.id(), false);
        throttle.loginSucceeded(AccountService.normalizeEmail(user.email()));
        return accounts.me(user.id());
    }

    /** 只有链接无效（410 token_invalid）才算一次失败；别的错误不记 */
    private void linkFailed(ApiException e, String ip) {
        if ("token_invalid".equals(e.code())) {
            throttle.linkFailed(ip);
        }
    }
}
