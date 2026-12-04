package app.chat.identity.internal;

import app.chat.identity.internal.Dtos.ChangePasswordRequest;
import app.chat.identity.internal.Dtos.ConsentRequest;
import app.chat.identity.internal.Dtos.InitialPasswordRequest;
import app.chat.identity.internal.Dtos.Me;
import app.chat.identity.internal.Dtos.UpdateMeRequest;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
class MeController {

    private final AccountService accounts;
    private final Sessions sessions;

    MeController(AccountService accounts, Sessions sessions) {
        this.accounts = accounts;
        this.sessions = sessions;
    }

    @GetMapping("/api/me")
    Me me(@AuthenticationPrincipal CurrentUser user) {
        return accounts.me(user.id());
    }

    /** 只改语言和深浅色。请求里带了 displayName 也不管（名字只有超级管理员能改）。 */
    @PatchMapping("/api/me")
    Me update(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody UpdateMeRequest body) {
        return accounts.updatePreferences(user.id(), body.locale(), body.theme());
    }

    @PostMapping("/api/me/password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void changePassword(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody ChangePasswordRequest body,
                        HttpSession session) {
        accounts.changePassword(user.id(), body.currentPassword(), body.newPassword());
        sessions.signOutEverywhere(user.id(), session.getId());
    }

    /**
     * 用临时密码登录以后设自己的密码。这个会话马上恢复正常（PasswordChangeGate 不再挡），
     * 其他设备（同样是拿临时密码登录的）都退出，要用新密码重新登录。
     * 只有用临时密码登录的会话能用：平常登录的会话（比如管理员重发临时密码时没退出成功的那台）一律
     * 409 password_already_set，不然不知道临时密码的人也能把密码改掉。
     */
    @PostMapping("/api/me/password/initial")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void setInitialPassword(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody InitialPasswordRequest body,
                            HttpSession session) {
        if (!Sessions.mustChangePassword(session)) {
            throw new ApiException(HttpStatus.CONFLICT, "password_already_set", "Password has already been set");
        }
        accounts.setInitialPassword(user.id(), body.newPassword());
        Sessions.passwordChanged(session);
        sessions.signOutEverywhere(user.id(), session.getId());
    }

    @PostMapping("/api/me/consents")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void consent(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody ConsentRequest body) {
        accounts.acceptPolicy(user.id(), body.policyVersion());
    }
}
