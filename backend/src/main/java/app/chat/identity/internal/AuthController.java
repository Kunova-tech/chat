package app.chat.identity.internal;

import app.chat.identity.internal.Dtos.EmailRequest;
import app.chat.identity.internal.Dtos.LoginRequest;
import app.chat.identity.internal.Dtos.Me;
import app.chat.identity.internal.Dtos.PolicyResponse;
import app.chat.identity.internal.Dtos.RegisterRequest;
import app.chat.identity.internal.Dtos.ResetPasswordRequest;
import app.chat.identity.internal.Dtos.TokenRequest;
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

    @PostMapping("/api/auth/register")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void register(@Valid @RequestBody RegisterRequest body, HttpServletRequest request) {
        throttle.checkMail(AccountService.normalizeEmail(body.email()), request.getRemoteAddr());
        accounts.register(body.email(), body.password(), body.displayName(), body.policyVersion(), body.locale(),
            body.next());
    }

    @PostMapping("/api/auth/resend-verification")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void resend(@Valid @RequestBody EmailRequest body, HttpServletRequest request) {
        throttle.checkMail(AccountService.normalizeEmail(body.email()), request.getRemoteAddr());
        accounts.resendVerification(body.email());
    }

    @PostMapping("/api/auth/verify-email")
    Me verify(@Valid @RequestBody TokenRequest body, HttpServletRequest request, HttpServletResponse response) {
        var userId = accounts.verifyEmail(body.token());
        sessions.signIn(userId, request, response);
        return accounts.me(userId);
    }

    @PostMapping("/api/auth/login")
    Me login(@Valid @RequestBody LoginRequest body, HttpServletRequest request, HttpServletResponse response) {
        var email = AccountService.normalizeEmail(body.email());
        var ip = request.getRemoteAddr();
        throttle.checkLogin(email, ip);
        UserRow user;
        try {
            user = accounts.checkPassword(email, body.password());
        } catch (ApiException e) {
            if ("invalid_credentials".equals(e.code())) {
                throttle.loginFailed(email, ip);
            }
            throw e;
        }
        throttle.loginSucceeded(email);
        sessions.signIn(user.id(), request, response);
        return accounts.me(user.id());
    }

    @PostMapping("/api/auth/password/forgot")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void forgot(@Valid @RequestBody EmailRequest body, HttpServletRequest request) {
        throttle.checkMail(AccountService.normalizeEmail(body.email()), request.getRemoteAddr());
        accounts.forgotPassword(body.email());
    }

    @PostMapping("/api/auth/password/reset")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void reset(@Valid @RequestBody ResetPasswordRequest body) {
        var user = accounts.resetPassword(body.token(), body.password());
        sessions.signOutEverywhere(user.id(), null);
        throttle.loginSucceeded(user.email());
    }
}
