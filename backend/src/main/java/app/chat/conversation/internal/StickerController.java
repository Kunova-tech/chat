package app.chat.conversation.internal;

import app.chat.conversation.internal.StickerDtos.EmojiRequest;
import app.chat.conversation.internal.StickerDtos.OrderRequest;
import app.chat.conversation.internal.StickerDtos.Pack;
import app.chat.conversation.internal.StickerDtos.PackNameRequest;
import app.chat.conversation.internal.StickerDtos.PacksResponse;
import app.chat.conversation.internal.StickerDtos.Sticker;
import app.chat.shared.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.UUID;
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

/** 自创贴纸：我的面板、贴纸包、贴纸、图片。规则见 StickerService。 */
@RestController
class StickerController {

    private final StickerService stickers;

    StickerController(StickerService stickers) {
        this.stickers = stickers;
    }

    @GetMapping("/api/stickers/packs")
    PacksResponse mine(@AuthenticationPrincipal CurrentUser user) {
        return new PacksResponse(stickers.mine(user.id()));
    }

    @PutMapping("/api/stickers/packs/order")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void reorderMine(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody OrderRequest body) {
        stickers.reorderMine(user.id(), body.ids());
    }

    @PostMapping("/api/stickers/packs")
    @ResponseStatus(HttpStatus.CREATED)
    Pack create(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody PackNameRequest body) {
        return stickers.create(user.id(), body.name());
    }

    @GetMapping("/api/stickers/packs/{packId}")
    Pack get(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId) {
        return stickers.get(packId, user.id());
    }

    @PatchMapping("/api/stickers/packs/{packId}")
    Pack rename(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId,
                @Valid @RequestBody PackNameRequest body) {
        return stickers.rename(packId, user.id(), body.name());
    }

    @DeleteMapping("/api/stickers/packs/{packId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId) {
        stickers.delete(packId, user.id());
    }

    /** 加到我的面板 */
    @PutMapping("/api/stickers/packs/{packId}/added")
    Pack add(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId) {
        return stickers.add(packId, user.id());
    }

    /** 从我的面板拿掉 */
    @DeleteMapping("/api/stickers/packs/{packId}/added")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId) {
        stickers.remove(packId, user.id());
    }

    @PostMapping(path = "/api/stickers/packs/{packId}/stickers", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    Sticker addSticker(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId,
                       @RequestParam("file") MultipartFile file,
                       @RequestParam(name = "emoji", required = false) String emoji) {
        return stickers.addSticker(packId, user.id(), file, emoji);
    }

    @PutMapping("/api/stickers/packs/{packId}/stickers/order")
    Pack reorderStickers(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId,
                         @Valid @RequestBody OrderRequest body) {
        return stickers.reorderStickers(packId, user.id(), body.ids());
    }

    @PatchMapping("/api/stickers/{stickerId}")
    Sticker setEmoji(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID stickerId,
                     @Valid @RequestBody EmojiRequest body) {
        return stickers.setEmoji(stickerId, user.id(), body.emoji());
    }

    @DeleteMapping("/api/stickers/{stickerId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteSticker(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID stickerId) {
        stickers.deleteSticker(stickerId, user.id());
    }

    /** 贴纸图片：登录了就能看。响应头和头像一样：不让浏览器猜类型、CSP sandbox，内容不变可以一直缓存。 */
    @GetMapping("/api/stickers/files/{key}")
    ResponseEntity<InputStreamResource> file(@PathVariable String key) {
        var in = stickers.open(key);
        return ResponseEntity.ok()
            .contentType(key.endsWith(".gif") ? MediaType.IMAGE_GIF : MediaType.IMAGE_PNG)
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'")
            .header(HttpHeaders.CACHE_CONTROL, "private, max-age=31536000, immutable")
            .body(new InputStreamResource(in));
    }
}
