package app.chat.identity.internal;

import app.chat.identity.internal.Dtos.Avatar;
import app.chat.identity.internal.Dtos.Cover;
import app.chat.shared.security.CurrentUser;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/**
 * 头像照片：换自己的、删自己的、看同公司的人的。管理员删员工照片在 AdminController。
 * 照片的响应头和附件下载一样防止被当成网页执行：不让浏览器猜类型、CSP sandbox；地址带版本号，内容永远不变，可以一直缓存。
 */
@RestController
class AvatarController {

    private final AvatarService avatars;
    private final CoverService covers;

    AvatarController(AvatarService avatars, CoverService covers) {
        this.avatars = avatars;
        this.covers = covers;
    }

    @PutMapping(path = "/api/me/avatar", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Avatar upload(@AuthenticationPrincipal CurrentUser user, @RequestParam("file") MultipartFile file) {
        return new Avatar(avatars.upload(user.id(), file));
    }

    @DeleteMapping("/api/me/avatar")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user) {
        avatars.delete(user.id());
    }

    @GetMapping("/api/users/{userId}/avatar/{version}")
    ResponseEntity<InputStreamResource> photo(@AuthenticationPrincipal CurrentUser user, @PathVariable String userId,
                                              @PathVariable String version) {
        var in = avatars.open(user.id(), userId, version);
        return ResponseEntity.ok()
            .contentType(MediaType.IMAGE_JPEG)
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'")
            // 同一个地址的内容永远不变（换照片地址就变），浏览器可以一直缓存（只缓存在自己的设备上）
            .header(HttpHeaders.CACHE_CONTROL, "private, max-age=31536000, immutable")
            .body(new InputStreamResource(in));
    }

    // ---- 个人资料页的封面照片（2026-12）：和头像一样的规矩 ----

    @PutMapping(path = "/api/me/cover", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Cover uploadCover(@AuthenticationPrincipal CurrentUser user, @RequestParam("file") MultipartFile file) {
        return new Cover(covers.upload(user.id(), file));
    }

    @DeleteMapping("/api/me/cover")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteCover(@AuthenticationPrincipal CurrentUser user) {
        covers.delete(user.id());
    }

    @GetMapping("/api/users/{userId}/cover/{version}")
    ResponseEntity<InputStreamResource> cover(@AuthenticationPrincipal CurrentUser user, @PathVariable String userId,
                                              @PathVariable String version) {
        var in = covers.open(user.id(), userId, version);
        return ResponseEntity.ok()
            .contentType(MediaType.IMAGE_JPEG)
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'")
            .header(HttpHeaders.CACHE_CONTROL, "private, max-age=31536000, immutable")
            .body(new InputStreamResource(in));
    }
}
