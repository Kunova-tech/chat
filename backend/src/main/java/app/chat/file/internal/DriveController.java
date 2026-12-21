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
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/**
 * 个人网盘（ADR-0027）和频道文件库（ADR-0028）的接口，都在 /api/drive 下；
 * 管理员调空间在 /api/admin/drive-quotas（个人）和 /api/admin/drive-team-quotas（团队）。
 */
@RestController
class DriveController {

    record NewFolder(UUID parentId, UUID channelId, String name) {
    }

    record Rename(String name) {
    }

    record Move(UUID parentId) {
    }

    record ShareRequest(List<DriveService.ShareEntry> entries, Boolean notifyPeople) {
    }

    record ToChat(UUID conversationId) {
    }

    record Save(UUID attachmentId, UUID parentId, UUID channelId) {
    }

    record Quota(Long bytes) {
    }

    record NewComment(String body, UUID parentId, Integer page, List<UUID> mentionIds) {
    }

    record Resolved(boolean resolved) {
    }

    record Notices(boolean notices) {
    }

    private final DriveService drive;
    private final DriveDownloads downloads;
    private final DriveVersions versions;
    private final DriveComments comments;
    private final DriveAdmin admin;
    private final UploadSessions uploads;

    DriveController(DriveService drive, DriveDownloads downloads, DriveVersions versions, DriveComments comments,
                    DriveAdmin admin, UploadSessions uploads) {
        this.drive = drive;
        this.downloads = downloads;
        this.versions = versions;
        this.comments = comments;
        this.admin = admin;
        this.uploads = uploads;
    }

    /** 打开文件夹；不带 folder 是我的最上层 */
    @GetMapping("/api/drive/items")
    DriveService.FolderView folder(@AuthenticationPrincipal CurrentUser user,
                                   @RequestParam(required = false) UUID folder) {
        return drive.folder(user.id(), folder);
    }

    /** 一项和它在哪（点聊天里的文件更新提醒、「动态」里的评论时打开） */
    @GetMapping("/api/drive/items/{id}")
    DriveService.Located item(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        return drive.item(user.id(), id);
    }

    /** 频道文件库的最上层 */
    @GetMapping("/api/drive/channels/{channelId}/items")
    DriveService.FolderView channel(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID channelId) {
        return drive.channelFolder(user.id(), channelId);
    }

    /** 我在的团队和频道（「文件」页左栏的「团队文件」） */
    @GetMapping("/api/drive/teams")
    List<DriveService.TeamLibrary> teams(@AuthenticationPrincipal CurrentUser user) {
        return drive.teamLibraries(user.id());
    }

    @GetMapping("/api/drive/recent")
    List<DriveService.Located> recent(@AuthenticationPrincipal CurrentUser user) {
        return drive.recent(user.id(), 8);
    }

    /** 按名字找我能打开的网盘、频道文件库、分享给我的文件 */
    @GetMapping("/api/drive/search")
    List<DriveService.Located> search(@AuthenticationPrincipal CurrentUser user, @RequestParam String q,
                                      @RequestParam(required = false) Integer limit) {
        return drive.search(user.id(), q, limit == null ? 20 : Math.clamp(limit, 1, 50));
    }

    /** 打开（预览）了一个文件，记进「最近打开」 */
    @PostMapping("/api/drive/items/{id}/opened")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void opened(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        drive.opened(user.id(), id);
    }

    /** 预览用的 PDF（PDF 原文件，或者 Word、Excel、PPT 转成的）。页面里用 pdf.js 取来画，所以按下载给 */
    @GetMapping("/api/drive/items/{id}/preview")
    ResponseEntity<Resource> preview(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) throws IOException {
        return pdf(downloads.preview(id, user.id()));
    }

    private ResponseEntity<Resource> pdf(DriveService.Content file) throws IOException {
        var name = file.row().name().replaceAll("\\.[^.]*$", "") + ".pdf";
        return ResponseEntity.ok()
            .contentType(MediaType.APPLICATION_PDF)
            .header(HttpHeaders.CONTENT_DISPOSITION,
                ContentDisposition.attachment().filename(name, StandardCharsets.UTF_8).build().toString())
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'")
            .cacheControl(CacheControl.noCache().cachePrivate())
            .body(new InputStreamResource(drive.open(file)));
    }

    /** 选中的文件和文件夹打成一个 zip 下载（边打边下，最多 2 GB） */
    @GetMapping("/api/drive/zip")
    ResponseEntity<StreamingResponseBody> zip(@AuthenticationPrincipal CurrentUser user,
                                              @RequestParam List<UUID> ids) {
        var plan = downloads.planZip(user.id(), ids);
        return ResponseEntity.ok()
            .contentType(MediaType.parseMediaType("application/zip"))
            .header(HttpHeaders.CONTENT_DISPOSITION,
                ContentDisposition.attachment().filename(plan.fileName(), StandardCharsets.UTF_8).build().toString())
            .header("X-Content-Type-Options", "nosniff")
            .cacheControl(CacheControl.noStore())
            .body(out -> downloads.writeZip(plan, out));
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
        return drive.createFolder(user.id(), body.parentId(), body.channelId(), body.name());
    }

    /** 上传一个文件；path 是上传整个文件夹时的相对路径（含文件名），里面的文件夹没有就建 */
    @PostMapping(path = "/api/drive/files", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    DriveService.ItemView upload(@AuthenticationPrincipal CurrentUser user, @RequestParam("file") MultipartFile file,
                                 @RequestParam(required = false) UUID parentId,
                                 @RequestParam(required = false) UUID channelId,
                                 @RequestParam(required = false) String path) {
        return drive.upload(user.id(), parentId, channelId, path, Incoming.of(file));
    }

    /** 分片上传传完的文件放进网盘（大文件，见 UploadController）；参数和上面一样 */
    @PostMapping(path = "/api/drive/files", params = "uploadId")
    @ResponseStatus(HttpStatus.CREATED)
    DriveService.ItemView uploaded(@AuthenticationPrincipal CurrentUser user, @RequestParam UUID uploadId,
                                   @RequestParam(required = false) UUID parentId,
                                   @RequestParam(required = false) UUID channelId,
                                   @RequestParam(required = false) String path) {
        return drive.upload(user.id(), parentId, channelId, path, uploads.completed(uploadId, user.id()));
    }

    /** 聊天里的附件存一份到网盘 */
    @PostMapping("/api/drive/saved")
    @ResponseStatus(HttpStatus.CREATED)
    DriveService.ItemView save(@AuthenticationPrincipal CurrentUser user, @RequestBody Save body) {
        return drive.saveAttachment(user.id(), body.attachmentId(), body.parentId(), body.channelId());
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

    /** 预览视频：服务器转好的 1080p 播放版，没转好、不用转的是原片（VideoPlays）。下载还是 content */
    @GetMapping("/api/drive/items/{id}/play")
    ResponseEntity<Resource> play(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) throws IOException {
        var play = drive.play(id, user.id());
        var row = play.row();
        return headers(row, row.image() || row.video() ? play.mimeType() : null)
            .header(HttpHeaders.ACCEPT_RANGES, "bytes")
            .body(new Stored(drive, play.key(), play.size()));
    }

    @GetMapping("/api/drive/items/{id}/thumbnail")
    ResponseEntity<Resource> thumbnail(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id)
        throws IOException {
        return serve(drive.content(id, user.id(), true), false);
    }

    // ---- 版本历史（ADR-0029） ----

    @GetMapping("/api/drive/items/{id}/versions")
    DriveVersions.History versions(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        return versions.history(user.id(), id);
    }

    /** 传新的一版（同一种文件），note 是这次改了什么（可以不写） */
    @PostMapping(path = "/api/drive/items/{id}/versions", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    DriveService.ItemView newVersion(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                     @RequestParam("file") MultipartFile file,
                                     @RequestParam(required = false) String note) {
        return versions.upload(user.id(), id, Incoming.of(file), note);
    }

    /** 分片上传传完的文件当新的一版 */
    @PostMapping(path = "/api/drive/items/{id}/versions", params = "uploadId")
    @ResponseStatus(HttpStatus.CREATED)
    DriveService.ItemView uploadedVersion(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                          @RequestParam UUID uploadId,
                                          @RequestParam(required = false) String note) {
        return versions.upload(user.id(), id, uploads.completed(uploadId, user.id()), note);
    }

    @PostMapping("/api/drive/items/{id}/versions/{versionId}/restore")
    DriveService.ItemView restoreVersion(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                         @PathVariable UUID versionId) {
        return versions.restore(user.id(), id, versionId);
    }

    @GetMapping("/api/drive/items/{id}/versions/{versionId}/content")
    ResponseEntity<Resource> versionContent(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                            @PathVariable UUID versionId,
                                            @RequestParam(defaultValue = "false") boolean download) throws IOException {
        return serve(versions.content(user.id(), id, versionId), download);
    }

    @GetMapping("/api/drive/items/{id}/versions/{versionId}/preview")
    ResponseEntity<Resource> versionPreview(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                            @PathVariable UUID versionId) throws IOException {
        return pdf(downloads.versionPreview(id, versionId, user.id()));
    }

    // ---- 评论 ----

    @GetMapping("/api/drive/items/{id}/comments")
    DriveComments.Comments comments(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        return comments.list(user.id(), id);
    }

    @PostMapping("/api/drive/items/{id}/comments")
    @ResponseStatus(HttpStatus.CREATED)
    DriveComments.CommentView comment(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                                      @RequestBody NewComment body) {
        return comments.add(user.id(), id, body.body(), body.parentId(), body.page(), body.mentionIds());
    }

    @PutMapping("/api/drive/items/{id}/comments/{commentId}/resolved")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void resolve(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @PathVariable UUID commentId,
                 @RequestBody Resolved body) {
        comments.resolve(user.id(), id, commentId, body.resolved());
    }

    @DeleteMapping("/api/drive/items/{id}/comments/{commentId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteComment(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @PathVariable UUID commentId) {
        comments.delete(user.id(), id, commentId);
    }

    // ---- 收藏、频道提醒、管理员看空间 ----

    @PutMapping("/api/drive/items/{id}/star")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void star(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        drive.star(user.id(), id, true);
    }

    @DeleteMapping("/api/drive/items/{id}/star")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void unstar(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        drive.star(user.id(), id, false);
    }

    @GetMapping("/api/drive/starred")
    List<DriveService.Located> starred(@AuthenticationPrincipal CurrentUser user) {
        return drive.starred(user.id());
    }

    @PutMapping("/api/drive/channels/{channelId}/notices")
    Notices setNotices(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID channelId,
                       @RequestBody Notices body) {
        return new Notices(drive.setNotices(user.id(), channelId, body.notices()));
    }

    @GetMapping("/api/admin/drive-usage")
    DriveAdmin.AdminUsage adminUsage(@AuthenticationPrincipal CurrentUser user) {
        return admin.usage(user.id());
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

    @GetMapping("/api/admin/drive-team-quotas/{teamId}")
    DriveService.Usage teamQuota(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        return drive.teamQuotaFor(user.id(), teamId);
    }

    /** 管理后台「团队」页：团队有几个文件、按类型各占多少、最近的文件（管理员在团队里才有） */
    @GetMapping("/api/admin/teams/{teamId}/files")
    DriveService.TeamFiles teamFiles(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        return drive.teamFiles(user.id(), teamId);
    }

    /** bytes 为 null 是改回默认 */
    @PutMapping("/api/admin/drive-team-quotas/{teamId}")
    DriveService.Usage setTeamQuota(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                                    @RequestBody Quota body) {
        return drive.setTeamQuota(user.id(), teamId, body.bytes());
    }

    /** 和聊天附件的下载一样：图片、视频在页面里直接显示，别的一律当附件下载；不让浏览器猜类型 */
    private ResponseEntity<Resource> serve(DriveService.Content file, boolean forceDownload) throws IOException {
        var row = file.row();
        boolean inline = (row.image() || row.video()) && !forceDownload;
        var builder = headers(row, inline ? file.mimeType() : null);
        if (file.key().equals(row.objectKey())) {
            return builder.header(HttpHeaders.ACCEPT_RANGES, "bytes").body(new Stored(drive, file.key(), row.size()));
        }
        return builder.body(new InputStreamResource(drive.open(file.key())));
    }

    /** inlineType 为 null 时当附件下载 */
    private static ResponseEntity.BodyBuilder headers(DriveRepository.ItemRow row, String inlineType) {
        boolean inline = inlineType != null;
        var type = inline ? MediaType.parseMediaType(inlineType) : MediaType.APPLICATION_OCTET_STREAM;
        var disposition = ContentDisposition.builder(inline ? "inline" : "attachment")
            .filename(row.name(), StandardCharsets.UTF_8).build();
        return ResponseEntity.ok()
            .contentType(type)
            .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
            // 传了新版本内容会变，能不能看也会变（视频转好以后换成播放版）：只缓存在自己的设备上，每次问一下
            .cacheControl(CacheControl.noCache().cachePrivate());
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
