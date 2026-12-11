package app.chat.file.internal;

import app.chat.shared.security.CurrentUser;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.core.io.AbstractResource;
import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** 个人网盘的接口（ADR-0027），都在 /api/drive 下；管理员调空间在 /api/admin/drive-quotas。 */
@RestController
class DriveController {

    record NewFolder(UUID parentId, String name) {
    }

    record Rename(String name) {
    }

    record Move(UUID parentId) {
    }

    record ShareRequest(List<DriveService.ShareEntry> entries, Boolean notifyPeople) {
    }

    record ToChat(UUID conversationId) {
    }

    record Save(UUID attachmentId, UUID parentId) {
    }

    record Quota(Long bytes) {
    }

    private final DriveService drive;

    DriveController(DriveService drive) {
        this.drive = drive;
    }

    /** 打开文件夹；不带 folder 是我的最上层 */
    @GetMapping("/api/drive/items")
    DriveService.FolderView folder(@AuthenticationPrincipal CurrentUser user,
                                   @RequestParam(required = false) UUID folder) {
        return drive.folder(user.id(), folder);
    }

    @GetMapping("/api/drive/shared")
    List<DriveService.SharedView> shared(@AuthenticationPrincipal CurrentUser user) {
        return drive.sharedWithMe(user.id());
    }

    @GetMapping("/api/drive/usage")
    DriveService.Usage usage(@AuthenticationPrincipal CurrentUser user) {
        return drive.usage(user.id());
    }

    @PostMapping("/api/drive/folders")
    @ResponseStatus(HttpStatus.CREATED)
    DriveService.ItemView createFolder(@AuthenticationPrincipal CurrentUser user, @RequestBody NewFolder body) {
        return drive.createFolder(user.id(), body.parentId(), body.name());
    }

    /** 上传一个文件；path 是上传整个文件夹时的相对路径（含文件名），里面的文件夹没有就建 */
    @PostMapping(path = "/api/drive/files", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    DriveService.ItemView upload(@AuthenticationPrincipal CurrentUser user, @RequestParam("file") MultipartFile file,
                                 @RequestParam(required = false) UUID parentId,
                                 @RequestParam(required = false) String path) {
        return drive.upload(user.id(), parentId, path, file);
    }

    /** 聊天里的附件存一份到网盘 */
    @PostMapping("/api/drive/saved")
    @ResponseStatus(HttpStatus.CREATED)
    DriveService.ItemView save(@AuthenticationPrincipal CurrentUser user, @RequestBody Save body) {
        return drive.saveAttachment(user.id(), body.attachmentId(), body.parentId());
    }

    @PutMapping("/api/drive/items/{id}/name")
    DriveService.ItemView rename(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                 @RequestBody Rename body) {
        return drive.rename(user.id(), id, body.name());
    }

    @PutMapping("/api/drive/items/{id}/parent")
    DriveService.ItemView move(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestBody Move body) {
        return drive.move(user.id(), id, body.parentId());
    }

    /** 删掉（进回收站） */
    @DeleteMapping("/api/drive/items/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        drive.delete(user.id(), id);
    }

    @GetMapping("/api/drive/trash")
    List<DriveService.TrashView> trash(@AuthenticationPrincipal CurrentUser user) {
        return drive.trash(user.id());
    }

    @PostMapping("/api/drive/trash/{id}/restore")
    DriveService.ItemView restore(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        return drive.restore(user.id(), id);
    }

    @DeleteMapping("/api/drive/trash/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void purge(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        drive.purge(user.id(), id);
    }

    @DeleteMapping("/api/drive/trash")
    Map<String, Integer> emptyTrash(@AuthenticationPrincipal CurrentUser user) {
        return Map.of("deleted", drive.emptyTrash(user.id()));
    }

    @GetMapping("/api/drive/items/{id}/shares")
    List<DriveService.ShareView> shares(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        return drive.shares(user.id(), id);
    }

    @PutMapping("/api/drive/items/{id}/shares")
    List<DriveService.ShareView> share(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                       @RequestBody ShareRequest body) {
        var entries = body.entries() == null ? List.<DriveService.ShareEntry>of() : body.entries();
        return drive.share(user.id(), id, entries, Boolean.TRUE.equals(body.notifyPeople()));
    }

    @GetMapping("/api/drive/share-targets")
    DriveService.Targets targets(@AuthenticationPrincipal CurrentUser user,
                                 @RequestParam(required = false, defaultValue = "") String query) {
        return drive.targets(user.id(), query, 8);
    }

    /** 复制成这个会话里还没发出去的附件，前端再带着返回的 id 发消息 */
    @PostMapping("/api/drive/items/{id}/attachment")
    @ResponseStatus(HttpStatus.CREATED)
    AttachmentService.Upload toChat(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                    @RequestBody ToChat body) {
        return drive.toConversation(user.id(), id, body.conversationId());
    }

    @GetMapping("/api/drive/items/{id}/content")
    ResponseEntity<Resource> content(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                     @RequestParam(defaultValue = "false") boolean download) throws IOException {
        return serve(drive.content(id, user.id(), false), download);
    }

    @GetMapping("/api/drive/items/{id}/thumbnail")
    ResponseEntity<Resource> thumbnail(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id)
        throws IOException {
        return serve(drive.content(id, user.id(), true), false);
    }

    @GetMapping("/api/admin/drive-quotas/{userId}")
    DriveService.Usage quota(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID userId) {
        return drive.quotaFor(user.id(), userId);
    }

    /** bytes 为 null 是改回默认 */
    @PutMapping("/api/admin/drive-quotas/{userId}")
    DriveService.Usage setQuota(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID userId,
                                @RequestBody Quota body) {
        return drive.setQuota(user.id(), userId, body.bytes());
    }

    /** 和聊天附件的下载一样：图片、视频在页面里直接显示，别的一律当附件下载；不让浏览器猜类型 */
    private ResponseEntity<Resource> serve(DriveService.Content file, boolean forceDownload) throws IOException {
        var row = file.row();
        boolean inline = (row.image() || row.video()) && !forceDownload;
        var type = inline ? MediaType.parseMediaType(file.mimeType()) : MediaType.APPLICATION_OCTET_STREAM;
        var disposition = ContentDisposition.builder(inline ? "inline" : "attachment")
            .filename(row.name(), StandardCharsets.UTF_8).build();
        var builder = ResponseEntity.ok()
            .contentType(type)
            .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
            // 文件内容不会变（id 对应的内容固定），但能不能看会变：只缓存在自己的设备上，每次问一下
            .cacheControl(CacheControl.noCache().cachePrivate());
        if (file.key().equals(row.objectKey())) {
            return builder.header(HttpHeaders.ACCEPT_RANGES, "bytes").body(new Stored(drive, file.key(), row.size()));
        }
        return builder.body(new InputStreamResource(drive.open(file.key())));
    }

    private static final class Stored extends AbstractResource {

        private final DriveService drive;
        private final String key;
        private final long size;

        Stored(DriveService drive, String key, long size) {
            this.drive = drive;
            this.key = key;
            this.size = size;
        }

        @Override
        public InputStream getInputStream() throws IOException {
            return drive.open(key);
        }

        @Override
        public long contentLength() {
            return size;
        }

        @Override
        public boolean exists() {
            return true;
        }

        @Override
        public String getDescription() {
            return "drive file";
        }
    }
}
