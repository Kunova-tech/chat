package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.LinkPreview;
import app.chat.shared.security.CurrentUser;
import java.time.Duration;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 链接卡片：输入框里贴了链接时先看预览（{@link LinkPreviewService}），卡片上的图 */
@RestController
class LinkPreviewController {

    private final LinkPreviewService previews;

    LinkPreviewController(LinkPreviewService previews) {
        this.previews = previews;
    }

    /** 拿到了 200 和卡片，拿不到 204 */
    @GetMapping("/api/link-previews")
    ResponseEntity<LinkPreview> lookup(@AuthenticationPrincipal CurrentUser user, @RequestParam String url) {
        return previews.lookup(url, user.id()).map(ResponseEntity::ok)
            .orElseGet(() -> ResponseEntity.noContent().build());
    }

    /** 卡片上的图。每抓一次换一个 id，内容不会变，浏览器可以一直缓存 */
    @GetMapping("/api/link-previews/images/{imageId}")
    ResponseEntity<byte[]> image(@PathVariable UUID imageId) {
        return previews.image(imageId)
            .map(img -> ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(img.type()))
                .cacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePrivate().immutable())
                .body(img.bytes()))
            .orElseGet(() -> ResponseEntity.notFound().build());
    }
}
