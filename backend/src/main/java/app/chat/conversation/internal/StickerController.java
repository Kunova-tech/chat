package app.chat.conversation.internal;

import app.chat.conversation.internal.StickerDtos.AudienceOptions;
import app.chat.conversation.internal.StickerDtos.CompanyPack;
import app.chat.conversation.internal.StickerDtos.CompanyPackPatch;
import app.chat.conversation.internal.StickerDtos.EditorsResponse;
import app.chat.conversation.internal.StickerDtos.HiddenRequest;
import app.chat.conversation.internal.StickerDtos.IdsRequest;
import app.chat.conversation.internal.StickerDtos.OrderRequest;
import app.chat.conversation.internal.StickerDtos.PackNameRequest;
import app.chat.conversation.internal.StickerDtos.Sticker;
import app.chat.conversation.internal.StickerDtos.StickersResponse;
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

/** 贴纸：我的收藏、公司贴纸包、贴纸编辑、图片。规则见 StickerService（ADR-0032）。 */
@RestController
class StickerController {

    private final StickerService stickers;

    StickerController(StickerService stickers) {
        this.stickers = stickers;
    }

    @GetMapping("/api/stickers")
    StickersResponse mine(@AuthenticationPrincipal CurrentUser user) {
        return stickers.mine(user.id());
    }

    /** 传一张图进我的收藏 */
    @PostMapping(path = "/api/stickers/favorites", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    Sticker addFavorite(@AuthenticationPrincipal CurrentUser user, @RequestParam("file") MultipartFile file) {
        return stickers.addFavorite(user.id(), file);
    }

    /** 收藏聊天里看到的一张贴纸：复制进我的收藏 */
    @PostMapping("/api/stickers/{stickerId}/saved")
    Sticker save(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID stickerId) {
        return stickers.save(stickerId, user.id());
    }

    @PutMapping("/api/stickers/packs/{packId}/stickers/order")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void reorderStickers(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId,
                         @Valid @RequestBody OrderRequest body) {
        stickers.reorderStickers(packId, user.id(), body.ids());
    }

    @PostMapping("/api/stickers/packs/{packId}/stickers/delete")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteStickers(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId,
                        @Valid @RequestBody IdsRequest body) {
        stickers.deleteStickers(packId, user.id(), body.ids());
    }

    // ---- 公司贴纸包（编辑和管理员） ----

    @PostMapping("/api/stickers/packs")
    @ResponseStatus(HttpStatus.CREATED)
    CompanyPack createCompanyPack(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody PackNameRequest body) {
        return stickers.createCompanyPack(user.id(), body.name());
    }

    @PutMapping("/api/stickers/packs/order")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void reorderCompanyPacks(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody OrderRequest body) {
        stickers.reorderCompanyPacks(user.id(), body.ids());
    }

    @PatchMapping("/api/stickers/packs/{packId}")
    CompanyPack updateCompanyPack(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId,
                                  @Valid @RequestBody CompanyPackPatch body) {
        return stickers.updateCompanyPack(packId, user.id(), body.name(), body.published(), body.everyone(), body.audience());
    }

    @DeleteMapping("/api/stickers/packs/{packId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteCompanyPack(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId) {
        stickers.deleteCompanyPack(packId, user.id());
    }

    @PostMapping(path = "/api/stickers/packs/{packId}/stickers", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    Sticker addToCompanyPack(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId,
                             @RequestParam("file") MultipartFile file) {
        return stickers.addToCompanyPack(packId, user.id(), file);
    }

    /** 我在自己的面板里隐藏或重新显示一个公司包 */
    @PutMapping("/api/stickers/packs/{packId}/hidden")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void setHidden(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID packId,
                   @RequestBody HiddenRequest body) {
        stickers.setHidden(packId, user.id(), body.hidden());
    }

    /** 选「谁能用」时的名单（编辑和管理员） */
    @GetMapping("/api/stickers/audience-options")
    AudienceOptions audienceOptions(@AuthenticationPrincipal CurrentUser user) {
        return stickers.audienceOptions(user.id());
    }

    // ---- 贴纸编辑（公司管理员） ----

    @GetMapping("/api/stickers/editors")
    EditorsResponse editors(@AuthenticationPrincipal CurrentUser user) {
        return new EditorsResponse(stickers.editors(user.id()));
    }

    @PutMapping("/api/stickers/editors/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void addEditor(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID userId) {
        stickers.setEditor(user.id(), userId, true);
    }

    @DeleteMapping("/api/stickers/editors/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void removeEditor(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID userId) {
        stickers.setEditor(user.id(), userId, false);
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
