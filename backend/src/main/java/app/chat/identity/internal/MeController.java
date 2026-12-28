package app.chat.identity.internal;

import app.chat.identity.internal.Dtos.ChangePasswordRequest;
import app.chat.identity.internal.Dtos.ConsentRequest;
import app.chat.identity.internal.Dtos.InitialPasswordRequest;
import app.chat.identity.internal.Dtos.Me;
import app.chat.identity.internal.Dtos.UpdateMeRequest;
import app.chat.shared.security.CurrentUser;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
class MeController {

    private final AccountService accounts;
    private final Sessions sessions;
    private final WallpaperService wallpapers;

    MeController(AccountService accounts, Sessions sessions, WallpaperService wallpapers) {
        this.accounts = accounts;
        this.sessions = sessions;
        this.wallpapers = wallpapers;
    }

    @GetMapping("/api/me")
    Me me(@AuthenticationPrincipal CurrentUser user) {
        return accounts.me(user.id());
    }

    /** 只改语言、深浅色和电话。请求里带了 displayName、部门也不管（只有管理员能改）。 */
    @PatchMapping("/api/me")
    Me update(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody UpdateMeRequest body) {
        return accounts.updatePreferences(user.id(), body.locale(), body.theme(), body.wallpaper(), body.phone());
    }

    // ---- 自己的图片当聊天背景（2026-12）：只有自己看得到 ----

    /** 上传并马上用上，返回改好的自己。 */
    @PutMapping(path = "/api/me/wallpaper", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Me uploadWallpaper(@AuthenticationPrincipal CurrentUser user, @RequestParam("file") MultipartFile file) {
        wallpapers.upload(user.id(), file);
        return accounts.me(user.id());
    }

    /** 删掉图片，正用着它就回到默认的那套。 */
    @DeleteMapping("/api/me/wallpaper")
    Me deleteWallpaper(@AuthenticationPrincipal CurrentUser user) {
        wallpapers.delete(user.id());
        return accounts.me(user.id());
    }

    @GetMapping("/api/me/wallpaper/{version}")
    ResponseEntity<InputStreamResource> wallpaper(@AuthenticationPrincipal CurrentUser user, @PathVariable String version) {
        return ResponseEntity.ok()
            .contentType(MediaType.IMAGE_JPEG)
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'")
            // 同一个地址的内容永远不变（换图片地址就变），浏览器可以一直缓存
            .header(HttpHeaders.CACHE_CONTROL, "private, max-age=31536000, immutable")
            .body(new InputStreamResource(wallpapers.open(user.id(), version)));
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
     * 只有用临时密码登录的会话能用：平常登录的会话一律 409 password_already_set，
     * 不然不知道临时密码的人也能把密码改掉。
     */
    @PostMapping("/api/me/password/initial")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void setInitialPassword(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody InitialPasswordRequest body,
                            HttpSession session) {
        if (!Sessions.mustChangePassword(session)) {
            throw AccountService.passwordAlreadySet();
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
