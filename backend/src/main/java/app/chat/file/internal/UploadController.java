package app.chat.file.internal;

import app.chat.shared.security.CurrentUser;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.UUID;
import org.springframework.http.HttpStatus;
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

/**
 * 分片上传（{@link UploadSessions}）。传完后带着 uploadId 调「发到会话」「传到网盘」「传新版本」那几个接口。
 */
@RestController
class UploadController {

    record Start(String fileName, long size) {
    }

    private final UploadSessions uploads;

    UploadController(UploadSessions uploads) {
        this.uploads = uploads;
    }

    @PostMapping("/api/uploads")
    @ResponseStatus(HttpStatus.CREATED)
    UploadSessions.Status start(@AuthenticationPrincipal CurrentUser user, @RequestBody Start body) {
        return uploads.start(user.id(), body.fileName(), body.size());
    }

    @GetMapping("/api/uploads/{id}")
    UploadSessions.Status status(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        return uploads.status(id, user.id());
    }

    /** 一块内容，请求体就是原始字节（application/octet-stream）；offset 是这块从第几个字节开始 */
    @PutMapping("/api/uploads/{id}")
    UploadSessions.Status part(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id,
                               @RequestParam long offset, HttpServletRequest request) {
        try {
            return uploads.write(id, user.id(), offset, request.getContentLengthLong(), request.getInputStream());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @DeleteMapping("/api/uploads/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void cancel(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        uploads.cancel(id, user.id());
    }
}
