package app.chat.identity.internal;

import app.chat.identity.internal.Dtos.ChangePasswordRequest;
import app.chat.identity.internal.Dtos.ConsentRequest;
import app.chat.identity.internal.Dtos.Me;
import app.chat.identity.internal.Dtos.UpdateMeRequest;
import app.chat.shared.security.CurrentUser;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import app.chat.shared.web.ApiException;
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

    @PatchMapping("/api/me")
    Me update(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody UpdateMeRequest body) {
        if (body.displayName() != null && body.displayName().isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "Name is empty");
        }
        return accounts.updateProfile(user.id(), body.displayName(), body.locale(), body.theme());
    }

    @PostMapping("/api/me/password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void changePassword(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody ChangePasswordRequest body,
                        HttpSession session) {
        accounts.changePassword(user.id(), body.currentPassword(), body.newPassword());
        sessions.signOutEverywhere(user.id(), session.getId());
    }

    @PostMapping("/api/me/consents")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void consent(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody ConsentRequest body) {
        accounts.acceptPolicy(user.id(), body.policyVersion());
    }
}
