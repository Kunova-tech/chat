package app.chat.work.internal;

import app.chat.shared.security.CurrentUser;
import app.chat.work.internal.WorkService.Summary;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.UUID;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** 「工作」页用的接口：除了红点，其余原样转给 AIOS，由 AIOS 检查内容和权限。固定工作、交接、管优先级只在 AIOS，这里没有。 */
@RestController
@RequestMapping("/api/work")
class WorkController {

    private final WorkService work;

    WorkController(WorkService work) {
        this.work = work;
    }

    @GetMapping("/summary")
    Summary summary(@AuthenticationPrincipal CurrentUser user) {
        return work.summary(user.id());
    }

    @GetMapping
    JsonNode board(@AuthenticationPrincipal CurrentUser user, @RequestParam(required = false) UUID open) {
        return work.board(user.id(), open);
    }

    @PostMapping("/seen")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void seen(@AuthenticationPrincipal CurrentUser user) {
        work.seen(user.id());
    }

    @PostMapping("/items/{id}/opened")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void opened(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        work.opened(user.id(), id);
    }

    @GetMapping("/items/{id}/log")
    JsonNode log(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        return work.read(user.id(), "/items/" + id + "/log");
    }

    @PostMapping("/own")
    JsonNode own(@AuthenticationPrincipal CurrentUser user, @RequestBody byte[] body) {
        return work.change(user.id(), "POST", "/own", body);
    }

    /** 派工作的弹窗要的：能派给谁。entityId 是管几家公司的 Head 选了哪一家。 */
    @GetMapping("/team")
    JsonNode team(@AuthenticationPrincipal CurrentUser user, @RequestParam(required = false) String entityId) {
        return work.team(user.id(), entityId);
    }

    @PostMapping("/items")
    JsonNode give(@AuthenticationPrincipal CurrentUser user, @RequestBody byte[] body) {
        return work.change(user.id(), "POST", "/items", body);
    }

    @PostMapping("/items/assign")
    JsonNode assign(@AuthenticationPrincipal CurrentUser user, @RequestBody byte[] body) {
        return work.change(user.id(), "POST", "/items/assign", body);
    }

    @PatchMapping("/items")
    JsonNode edit(@AuthenticationPrincipal CurrentUser user, @RequestBody byte[] body) {
        return work.change(user.id(), "PATCH", "/items", body);
    }

    @PostMapping("/items/plan")
    JsonNode plan(@AuthenticationPrincipal CurrentUser user, @RequestBody byte[] body) {
        return work.change(user.id(), "POST", "/items/plan", body);
    }

    @PostMapping("/items/remove")
    JsonNode remove(@AuthenticationPrincipal CurrentUser user, @RequestBody byte[] body) {
        return work.change(user.id(), "POST", "/items/remove", body);
    }

    @PutMapping("/items/{id}/steps")
    JsonNode steps(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestBody byte[] body) {
        return work.change(user.id(), "PUT", "/items/" + id + "/steps", body);
    }

    @PostMapping("/items/{id}/submit")
    JsonNode submit(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestBody byte[] body) {
        return work.change(user.id(), "POST", "/items/" + id + "/submit", body);
    }

    @PostMapping("/items/{id}/withdraw")
    JsonNode withdraw(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        return work.change(user.id(), "POST", "/items/" + id + "/withdraw", null);
    }

    @PostMapping("/items/{id}/extension")
    JsonNode extension(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestBody byte[] body) {
        return work.change(user.id(), "POST", "/items/" + id + "/extension", body);
    }

    @PostMapping("/items/{id}/decision")
    JsonNode decision(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id, @RequestBody byte[] body) {
        return work.change(user.id(), "POST", "/items/" + id + "/decision", body);
    }

    @PostMapping("/undo/{ticket}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void undo(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID ticket) {
        work.change(user.id(), "POST", "/undo/" + ticket, null);
    }

    /** 正文就是文件本身，边收边转给 AIOS，不在这里存。 */
    @PostMapping("/files")
    JsonNode upload(@AuthenticationPrincipal CurrentUser user, @RequestParam String entityId, @RequestParam String name,
                    HttpServletRequest request) throws IOException {
        return work.upload(user.id(), entityId, name, request.getContentLengthLong(), request.getInputStream());
    }

    /** 一律当下载给，不让别人传的网页在 chat 的网址下打开；图片和视频由页面自己取了再显示。 */
    @GetMapping("/files/{id}")
    ResponseEntity<InputStreamResource> file(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID id) {
        var file = work.download(user.id(), id);
        var answer = ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_TYPE, "application/octet-stream")
            .header("X-Content-Type-Options", "nosniff")
            .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
            .header(HttpHeaders.CONTENT_DISPOSITION, file.disposition());
        if (file.size() >= 0) {
            answer.contentLength(file.size());
        }
        return answer.body(new InputStreamResource(file.content()));
    }
}
