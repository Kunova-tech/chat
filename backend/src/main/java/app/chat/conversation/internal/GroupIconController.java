package app.chat.conversation.internal;

import app.chat.shared.security.CurrentUser;
import java.util.UUID;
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
 * 小群、频道、话题的图片图标：换、删、看（频道和话题用 /api/conversations/{id}/icon，小群原来的 /api/chats/{id}/icon 也一样）。响应头和头像照片一样：不让浏览器猜类型、CSP sandbox，地址带版本号可以一直缓存。
 */
@RestController
class GroupIconController {

    /** PUT 的返回：新图标的地址 */
    record Icon(String iconUrl) {
    }

    private final GroupIconService icons;

    GroupIconController(GroupIconService icons) {
        this.icons = icons;
    }

    @PutMapping(path = {"/api/chats/{conversationId}/icon", "/api/conversations/{conversationId}/icon"}, consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Icon upload(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                @RequestParam("file") MultipartFile file) {
        return new Icon(icons.upload(conversationId, user.id(), file));
    }

    @DeleteMapping({"/api/chats/{conversationId}/icon", "/api/conversations/{conversationId}/icon"})
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId) {
        icons.delete(conversationId, user.id());
    }

    @GetMapping("/api/chats/{conversationId}/icon/{version}")
    ResponseEntity<InputStreamResource> icon(@AuthenticationPrincipal CurrentUser user,
                                             @PathVariable UUID conversationId, @PathVariable String version) {
        var in = icons.open(conversationId, user.id(), version);
        return ResponseEntity.ok()
            .contentType(MediaType.IMAGE_JPEG)
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'")
            .header(HttpHeaders.CACHE_CONTROL, "private, max-age=31536000, immutable")
            .body(new InputStreamResource(in));
    }
}
