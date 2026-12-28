package app.chat.file.internal;

import app.chat.file.internal.AttachmentService.Upload;
import app.chat.shared.tally.SharedTally;
import app.chat.shared.web.ApiException;
import app.chat.shared.security.CurrentUser;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.io.InputStream;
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
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/**
 * 上传和下载。下载的响应头防止用户上传的文件在我们的域名下被当成网页执行：
 * 只有图片和视频在页面里直接显示，其他一律当附件下载；不让浏览器猜类型；CSP sandbox。
 * 原文件支持 Range（拖视频进度条时浏览器只要一段），缩略图不支持。
 */
@RestController
class FileController {

    private final AttachmentService attachments;
    private final UploadSessions uploads;
    private final DriveDownloads downloads;
    private final AttachmentPreviews previews;

    FileController(AttachmentService attachments, UploadSessions uploads, DriveDownloads downloads,
                   AttachmentPreviews previews) {
        this.previews = previews;
        this.attachments = attachments;
        this.downloads = downloads;
        this.uploads = uploads;
    }

    @PostMapping(path = "/api/conversations/{conversationId}/attachments", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ResponseEntity<Upload> upload(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                                  @RequestParam("file") MultipartFile file,
                                  @RequestParam(required = false) Integer durationMs,
                                  @RequestParam(required = false) String waveform,
                                  @RequestParam(required = false) Integer roundMs) {
        // 带了 durationMs 就是语音消息；带了 roundMs 是圆形视频消息（两样不能一起）
        var voice = durationMs == null ? null : new AttachmentService.Voice(durationMs, waveform);
        return ResponseEntity.status(HttpStatus.CREATED)
            .body(attachments.upload(conversationId, user.id(), Incoming.of(file), voice, roundMs));
    }

    /** 分片上传传完的文件变成这个会话里的附件（大文件，见 UploadController）；返回和上面一样 */
    @PostMapping(path = "/api/conversations/{conversationId}/attachments", params = "uploadId")
    ResponseEntity<Upload> uploaded(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                                    @RequestParam UUID uploadId) {
        return ResponseEntity.status(HttpStatus.CREATED)
            .body(attachments.upload(conversationId, user.id(), uploads.completed(uploadId, user.id()), null, null));
    }

    /** 发之前剪视频（剪头尾、裁画面、转、翻）：返回剪好的新附件，还没发出去；剪完才返回 */
    @PostMapping("/api/files/{attachmentId}/edit")
    ResponseEntity<Upload> editVideo(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID attachmentId,
                                     @RequestBody VideoEdits.Edit edit) {
        return ResponseEntity.status(HttpStatus.CREATED).body(attachments.editVideo(attachmentId, user.id(), edit));
    }

    /**
     * 会话里发过的文件，新的在前（order=oldest 旧的在前）；翻页：before（旧的在前时是 after）是上一页最后一个的 seq；
     * kind=media 只要图片和视频，kind=files 只要别的文件；sender 只要这个人发的；q 只要文件名里有这几个字的；给了 timeZone，第一页带上每天几个、谁发过
     */
    @GetMapping("/api/conversations/{conversationId}/files")
    AttachmentService.SharedPage shared(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                                        @RequestParam(required = false) Long before,
                                        @RequestParam(defaultValue = "30") int limit,
                                        @RequestParam(required = false) String kind,
                                        @RequestParam(required = false) Long after,
                                        @RequestParam(defaultValue = "newest") String order,
                                        @RequestParam(required = false) UUID sender,
                                        @RequestParam(required = false) String q,
                                        @RequestParam(required = false) String timeZone) {
        if (!order.equals("newest") && !order.equals("oldest")) {
            throw ApiException.invalidField("order", "invalid", "order must be newest or oldest");
        }
        boolean oldestFirst = order.equals("oldest");
        return attachments.shared(conversationId, user.id(),
            new AttachmentRepository.SharedQuery(AttachmentRepository.SharedKind.parse(kind), sender, oldestFirst,
                oldestFirst ? after : before, q),
            limit, SharedTally.zone(timeZone));
    }

    /** 几个附件打成一个 zip 下载（边打边下）：消息右键「全部下载」、多选后下载 */
    @GetMapping("/api/files/zip")
    ResponseEntity<StreamingResponseBody> zip(@AuthenticationPrincipal CurrentUser user, @RequestParam List<UUID> ids) {
        var plan = attachments.zipPlan(ids, user.id());
        return ResponseEntity.ok()
            .contentType(MediaType.parseMediaType("application/zip"))
            .header(HttpHeaders.CONTENT_DISPOSITION,
                ContentDisposition.attachment().filename(plan.fileName(), StandardCharsets.UTF_8).build().toString())
            .header("X-Content-Type-Options", "nosniff")
            .cacheControl(CacheControl.noStore())
            .body(out -> downloads.writeZip(plan, out));
    }

    @GetMapping("/api/files/{attachmentId}")
    ResponseEntity<Resource> download(@AuthenticationPrincipal CurrentUser user,
                                                 @PathVariable UUID attachmentId,
                                                 @RequestParam(defaultValue = "false") boolean download,
                                                 @RequestParam(required = false) Integer version)
        throws IOException {
        var row = attachments.readable(attachmentId, user.id(), version);
        // 能在聊天里编辑的文件（ADR-0039），不写第几版时给最新的，下次可能就不一样了：浏览器每次都要来问
        boolean settled = version != null || !AttachmentVersions.editable(row);
        return serve(new AttachmentService.Download(row, row.objectKey(), row.mimeType(), false), download, settled);
    }

    @GetMapping("/api/files/{attachmentId}/thumbnail")
    ResponseEntity<Resource> thumbnail(@AuthenticationPrincipal CurrentUser user,
                                                  @PathVariable UUID attachmentId) throws IOException {
        return serve(attachments.download(attachmentId, user.id(), true), false, true);
    }

    /**
     * 在页面里播放的视频：服务器转好了播放版（1080p 的 MP4，VideoPlays）就给它，还没转好、不用转的给原片。
     * 下载还是走上面的 /api/files/{id}（原片）。还没转好时不让浏览器缓存，转好以后再打开就是播放版
     */
    @GetMapping("/api/files/{attachmentId}/play")
    ResponseEntity<Resource> play(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID attachmentId)
        throws IOException {
        var play = attachments.play(attachmentId, user.id());
        var row = play.row();
        boolean inline = row.image() || row.video();
        var builder = headers(row, inline ? play.mimeType() : null, play.settled()
            ? CacheControl.maxAge(java.time.Duration.ofDays(365)).cachePrivate().immutable()
            : CacheControl.noCache().cachePrivate());
        return builder.header(HttpHeaders.ACCEPT_RANGES, "bytes")
            .body(new StoredFile(attachments, play.key(), play.size()));
    }

    /** 在聊天里一页页看的 PDF：PDF 原文件，或者 Word、PPT 转成的。页面里用 pdf.js 取来画，所以按下载给 */
    @GetMapping("/api/files/{attachmentId}/preview")
    ResponseEntity<Resource> preview(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID attachmentId,
                                     @RequestParam(required = false) Integer version)
        throws IOException {
        return prepared(previews.pages(attachmentId, user.id(), version), MediaType.APPLICATION_PDF);
    }

    /** 在聊天里看的 Excel 表格（SheetGrids.Grid） */
    @GetMapping("/api/files/{attachmentId}/sheets")
    ResponseEntity<Resource> sheets(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID attachmentId,
                                    @RequestParam(required = false) Integer version)
        throws IOException {
        return prepared(previews.sheets(attachmentId, user.id(), version), MediaType.APPLICATION_JSON);
    }

    private ResponseEntity<Resource> prepared(AttachmentPreviews.Preview file, MediaType type) throws IOException {
        // 撤回以后不能再从浏览器缓存里打开，所以每次都来问
        return headers(file.row(), null, CacheControl.noStore()).contentType(type)
            .body(new InputStreamResource(attachments.open(file.key())));
    }

    private ResponseEntity<Resource> serve(AttachmentService.Download file, boolean forceDownload, boolean settled)
        throws IOException {
        var row = file.row();
        boolean inline = (row.image() || row.video()) && !forceDownload;
        // settled：内容永远不变，浏览器可以一直缓存（只缓存在自己的设备上）
        var builder = headers(row, inline ? file.mimeType() : null, settled
            ? CacheControl.maxAge(java.time.Duration.ofDays(365)).cachePrivate().immutable()
            : CacheControl.noCache().cachePrivate());
        if (file.key().equals(row.objectKey())) {
            // 原文件知道大小：交给 Spring 处理 Range（206，只回要的那一段），长度也由它写
            return builder.header(HttpHeaders.ACCEPT_RANGES, "bytes")
                .body(new StoredFile(attachments, file.key(), row.size()));
        }
        return builder.body(new InputStreamResource(attachments.open(file.key())));
    }

    /** inlineType 为 null 时当附件下载（application/octet-stream） */
    private static ResponseEntity.BodyBuilder headers(AttachmentRepository.AttachmentRow row, String inlineType,
                                                      CacheControl cache) {
        boolean inline = inlineType != null;
        var type = inline ? MediaType.parseMediaType(inlineType) : MediaType.APPLICATION_OCTET_STREAM;
        var disposition = ContentDisposition.builder(inline ? "inline" : "attachment")
            .filename(row.fileName(), StandardCharsets.UTF_8).build();
        return ResponseEntity.ok()
            .contentType(type)
            .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
            .header("X-Content-Type-Options", "nosniff")
            .header("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'")
            .cacheControl(cache);
    }

    /** 存储里的一个文件，每次读都重新打开（Range 请求要从头跳到要的位置） */
    private static final class StoredFile extends AbstractResource {

        private final AttachmentService attachments;
        private final String key;
        private final long size;

        StoredFile(AttachmentService attachments, String key, long size) {
            this.attachments = attachments;
            this.key = key;
            this.size = size;
        }

        @Override
        public InputStream getInputStream() throws IOException {
            return attachments.open(key);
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
            return "attachment";
        }
    }
}
