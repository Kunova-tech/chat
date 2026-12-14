package app.chat.file.internal;

import app.chat.file.internal.FileCenterRepository.ConversationCount;
import app.chat.file.internal.FileCenterRepository.FileType;
import app.chat.file.internal.FileCenterRepository.Filter;
import app.chat.file.internal.FileCenterRepository.Scope;
import app.chat.identity.UserDirectory;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.web.ApiException;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 「文件」页：我所在的所有聊天和频道里发过的文件汇总在一处（像 Teams 的 OneDrive 页，但只有聊天里发过的文件，没有网盘）。
 * 列表、左边栏的数字和分组、收藏。看得到哪些文件见 {@link FileCenterRepository}
 */
@RestController
class FileCenterController {

    static final int MAX_LIMIT = 100;
    static final int GROUPS = 50;
    static final int QUERY_MAX = 100;

    /** 列表里的一个文件 */
    record FileItem(UUID id, String fileName, String mimeType, long size, Integer width, Integer height, boolean image,
                    boolean thumbnail, UUID messageId, long seq, UUID senderId, String senderName, UUID conversationId,
                    String conversationType, UUID teamId, boolean starred, Instant createdAt) {
    }

    /** nextCursor 为空就是没有更多了 */
    record FilePage(List<FileItem> files, String nextCursor) {
    }

    record Overview(long received, long mine, long starred, List<Sender> senders,
                    List<ConversationCount> conversations) {
    }

    /** 「按同事看」的一个人：带上头像地址，前端才画得出照片（没有照片就是空，画首字母） */
    record Sender(UUID userId, String displayName, String avatarUrl, long count, Instant latest) {
    }

    private final FileCenterRepository files;
    private final UserDirectory directory;

    FileCenterController(FileCenterRepository files, UserDirectory directory) {
        this.files = files;
        this.directory = directory;
    }

    @GetMapping("/api/files")
    FilePage list(@AuthenticationPrincipal CurrentUser user,
                  @RequestParam(required = false) String scope,
                  @RequestParam(required = false) String type,
                  @RequestParam(required = false) String q,
                  @RequestParam(required = false) UUID sender,
                  @RequestParam(required = false) UUID conversation,
                  @RequestParam(required = false) String cursor,
                  @RequestParam(defaultValue = "30") int limit) {
        var query = q == null || q.isBlank() ? null : q.strip();
        if (query != null && query.length() > QUERY_MAX) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "q is too long");
        }
        var filter = new Filter(Scope.parse(scope), FileType.parse(type), query, sender, conversation);
        Instant beforeAt = null;
        UUID beforeId = null;
        if (cursor != null && !cursor.isEmpty()) {
            int cut = cursor.lastIndexOf('_');
            try {
                beforeAt = Instant.parse(cursor.substring(0, Math.max(cut, 0)));
                beforeId = UUID.fromString(cursor.substring(cut + 1));
            } catch (DateTimeParseException | IllegalArgumentException | StringIndexOutOfBoundsException e) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "cursor is not valid");
            }
        }
        int size = Math.clamp(limit, 1, MAX_LIMIT);
        var rows = files.list(user.id(), filter, beforeAt, beforeId, size + 1);
        var page = rows.stream().limit(size).map(r -> new FileItem(r.id(), r.fileName(), r.mimeType(), r.size(),
            r.width(), r.height(), r.mimeType().startsWith("image/"), r.thumbnail(), r.messageId(), r.seq(),
            r.senderId(), r.senderName(), r.conversationId(), r.conversationType(), r.teamId(), r.starred(),
            r.createdAt())).toList();
        String next = null;
        if (rows.size() > size) {
            var last = page.get(page.size() - 1);
            next = last.createdAt() + "_" + last.id();
        }
        return new FilePage(page, next);
    }

    @GetMapping("/api/files/overview")
    @Transactional(readOnly = true)
    Overview overview(@AuthenticationPrincipal CurrentUser user) {
        var counts = files.counts(user.id());
        var counted = files.senders(user.id(), GROUPS);
        var people = directory.findAll(counted.stream().map(s -> s.userId()).toList());
        var senders = counted.stream().map(s -> {
            var person = people.get(s.userId());
            return new Sender(s.userId(), s.displayName(), person == null ? null : person.avatarUrl(), s.count(), s.latest());
        }).toList();
        return new Overview(counts.received(), counts.mine(), counts.starred(), senders,
            files.conversations(user.id(), GROUPS));
    }

    /** 收藏：只能收藏自己看得到的文件，别的一律 404（和下载一样，不说是不存在还是没权限） */
    @PutMapping("/api/files/{attachmentId}/star")
    ResponseEntity<Void> star(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID attachmentId) {
        if (!files.visible(user.id(), attachmentId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "file_not_found", "File not found");
        }
        files.star(user.id(), attachmentId);
        return ResponseEntity.noContent().build();
    }

    /** 取消收藏：没收藏过也算成功 */
    @DeleteMapping("/api/files/{attachmentId}/star")
    ResponseEntity<Void> unstar(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID attachmentId) {
        files.unstar(user.id(), attachmentId);
        return ResponseEntity.noContent().build();
    }
}
