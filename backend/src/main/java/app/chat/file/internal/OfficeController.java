package app.chat.file.internal;

import app.chat.file.internal.AttachmentVersions.History;
import app.chat.file.internal.OfficeEditing.Editor;
import app.chat.file.internal.OfficeEditing.EditorRequest;
import app.chat.shared.security.CurrentUser;
import java.io.IOException;
import java.util.Map;
import java.util.UUID;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.JsonNode;

/**
 * 在线编辑和版本（ADR-0039）。/api/office/** 是文档服务器来的，不登录、不要防伪令牌（SecurityConfig 放行），靠签名认。
 */
@RestController
class OfficeController {

    private final AttachmentVersions versions;
    private final OfficeEditing editing;
    private final OfficeOffline offline;
    private final OfficeTokens tokens;
    private final AttachmentService attachments;
    private final OfficeProperties office;

    OfficeController(AttachmentVersions versions, OfficeEditing editing, OfficeOffline offline, OfficeTokens tokens, AttachmentService attachments,
                     OfficeProperties office) {
        this.versions = versions;
        this.editing = editing;
        this.offline = offline;
        this.tokens = tokens;
        this.attachments = attachments;
        this.office = office;
    }

    @GetMapping("/api/files/{attachmentId}/versions")
    History history(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID attachmentId) {
        return versions.history(attachmentId, user.id());
    }

    @PostMapping("/api/files/{attachmentId}/versions/{number}/restore")
    History restore(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID attachmentId, @PathVariable int number) {
        return versions.restore(attachmentId, user.id(), number);
    }

    @PostMapping("/api/files/{attachmentId}/editor")
    Editor open(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID attachmentId,
                @RequestBody EditorRequest request) {
        return editing.open(attachmentId, user.id(), request);
    }

    @PostMapping("/api/drive/items/{itemId}/editor")
    Editor openDrive(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID itemId, @RequestBody EditorRequest request) {
        return editing.openDrive(itemId, user.id(), request);
    }

    /** 断网时改的（ADR-0040）能不能存成新的一版：save、busy（等一下再问）、copy（只能另存一份） */
    @GetMapping("/api/files/{id}/offline")
    OfflineState offlineState(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestParam int base,
                              @RequestParam long away) {
        return OfflineState.of(offline.state(user.id(), new OfficeOffline.Edit(false, id, base, Math.max(0, away))));
    }

    @GetMapping("/api/drive/items/{id}/offline")
    OfflineState offlineDriveState(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestParam int base,
                                   @RequestParam long away) {
        return OfflineState.of(offline.state(user.id(), new OfficeOffline.Edit(true, id, base, Math.max(0, away))));
    }

    record OfflineState(String state) {
        static OfflineState of(OfficeOffline.State state) {
            return new OfflineState(state.name().toLowerCase(java.util.Locale.ROOT));
        }
    }

    @PostMapping("/api/files/{id}/offline")
    OfficeOffline.Result saveOffline(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestParam int base,
                                     @RequestParam long away, @RequestParam UUID send,
                                     @RequestParam(defaultValue = "false") boolean copy, @RequestParam String name, @RequestParam(defaultValue = "zh") String lang,
                                     @RequestParam MultipartFile file) throws IOException {
        try (var in = file.getInputStream()) {
            return offline.save(user.id(), new OfficeOffline.Edit(false, id, base, Math.max(0, away)), send, name, lang, copy, in);
        }
    }

    @PostMapping("/api/drive/items/{id}/offline")
    OfficeOffline.Result saveOfflineDrive(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestParam int base,
                                          @RequestParam long away, @RequestParam UUID send,
                                          @RequestParam(defaultValue = "false") boolean copy, @RequestParam String name, @RequestParam(defaultValue = "zh") String lang,
                                          @RequestParam MultipartFile file) throws IOException {
        try (var in = file.getInputStream()) {
            return offline.save(user.id(), new OfficeOffline.Edit(true, id, base, Math.max(0, away)), send, name, lang, copy, in);
        }
    }

    /** 编辑器在哪：前端提前下载它的程序用（preload.html）。没开在线编辑时 url 是 null */
    @GetMapping("/api/editor")
    EditorSite site() {
        return new EditorSite(office.configured() ? office.url() : null);
    }

    record EditorSite(String url) {
    }

    @GetMapping("/api/office/file")
    ResponseEntity<Resource> file(@RequestParam String token) throws IOException {
        // 断网时改的内容，转换时来取
        var handed = tokens.verify(token).filter(c -> "offline".equals(c.path("use").asString("")))
            .map(c -> offline.handed(UUID.fromString(c.path("id").asString()))).orElse(null);
        if (handed != null) {
            return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM).cacheControl(CacheControl.noStore())
                .header("X-Content-Type-Options", "nosniff").body(new ByteArrayResource(handed));
        }
        var row = editing.file(token).orElse(null);
        if (row == null) {
            return ResponseEntity.status(404).build();
        }
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM).contentLength(row.size())
            .header("Content-Disposition", "attachment").header("X-Content-Type-Options", "nosniff")
            .cacheControl(CacheControl.noStore())
            .body(new InputStreamResource(attachments.open(row.key())));
    }

    /** 回 error 0 是收到了；1 是没存成，文档服务器会留着那份文件 */
    @PostMapping("/api/office/callback")
    ResponseEntity<Map<String, Integer>> callback(@RequestBody JsonNode body) {
        var claims = tokens.verify(body.path("token").asString(null)).orElse(null);
        if (claims == null) {
            return ResponseEntity.status(401).build();
        }
        return ResponseEntity.ok(Map.of("error", editing.callback(claims) ? 0 : 1));
    }
}
