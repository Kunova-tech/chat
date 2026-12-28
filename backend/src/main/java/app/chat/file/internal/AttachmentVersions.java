package app.chat.file.internal;

import app.chat.conversation.AttachmentChanges;
import app.chat.conversation.ChannelPosting;
import app.chat.file.FileStorage;
import app.chat.file.internal.AttachmentRepository.AttachmentRow;
import app.chat.file.internal.AttachmentRepository.VersionRow;
import app.chat.identity.UserDirectory;
import app.chat.shared.web.ApiException;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * 聊天里的文件改过以后的每一版（ADR-0039）。attachments 里永远是最新一版，所以下载、转发、搜索不用管版本；
 * 旧的在 attachment_versions，引用（ADR-0038）记着是第几版，点开还是那一版。
 * 能看这个会话的人都能看旧版；能在这个会话里发消息的人才能编辑、恢复。
 */
@Service
class AttachmentVersions {

    private static final Logger log = LoggerFactory.getLogger(AttachmentVersions.class);

    /** 最多留这么多旧版：再多就从旧的开始删，第一版（原文件）和被引用过的不删 */
    static final int KEEP = 30;

    /** 能在线编辑的文件（扩展名）和编辑器的种类 */
    static final Map<String, String> EDITABLE = Map.of("docx", "word", "xlsx", "cell", "pptx", "slide", "pdf", "pdf");

    record VersionView(int number, boolean current, @JsonInclude(JsonInclude.Include.NON_NULL) UUID by,
                       @JsonInclude(JsonInclude.Include.NON_NULL) String byName, Instant at, long size) {
    }

    /** 新的在前。canEdit：能在线编辑（开了文档服务器、文件不太大、能发消息）；canRestore：能恢复旧版 */
    record History(UUID id, int version, boolean canEdit, boolean canRestore, List<VersionView> versions) {
    }

    private final AttachmentService service;
    private final AttachmentRepository attachments;
    private final FileStorage storage;
    private final ChannelPosting posting;
    private final AttachmentChanges changes;
    private final UserDirectory directory;
    private final OfficeProperties office;

    AttachmentVersions(AttachmentService service, AttachmentRepository attachments, FileStorage storage,
                       ChannelPosting posting, AttachmentChanges changes, UserDirectory directory, OfficeProperties office) {
        this.service = service;
        this.attachments = attachments;
        this.storage = storage;
        this.posting = posting;
        this.changes = changes;
        this.directory = directory;
        this.office = office;
    }

    static boolean editable(AttachmentRow row) {
        return EDITABLE.containsKey(DocumentPreviews.extension(row.fileName()));
    }

    History history(UUID attachmentId, UUID userId) {
        var row = service.readable(attachmentId, userId);
        var old = attachments.oldVersions(attachmentId);
        var ids = new ArrayList<UUID>();
        ids.add(row.changedBy());
        old.forEach(v -> ids.add(v.createdBy()));
        var people = directory.findAll(ids.stream().filter(Objects::nonNull).distinct().toList());
        var list = new ArrayList<VersionView>();
        list.add(new VersionView(row.version(), true, row.changedBy(), name(people, row.changedBy()), row.changedAt(), row.size()));
        for (var v : old) {
            list.add(new VersionView(v.number(), false, v.createdBy(), name(people, v.createdBy()), v.createdAt(), v.size()));
        }
        boolean mayChange = row.messageId() != null && editable(row) && posting.canPost(row.conversationId(), userId);
        return new History(attachmentId, row.version(),
            mayChange && office.configured() && row.size() <= DocumentPreviews.MAX_SOURCE_BYTES, mayChange, list);
    }

    /** 能改的附件：看不到 404 / 403，不能发消息 403，不是能编辑的文件 415 */
    AttachmentRow changeable(UUID attachmentId, UUID userId) {
        var row = service.readable(attachmentId, userId);
        if (row.messageId() == null) {
            throw AttachmentService.notFound();
        }
        if (!editable(row)) {
            throw new ApiException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "not_editable", "This kind of file can't be edited here");
        }
        if (!posting.canPost(row.conversationId(), userId)) {
            throw ApiException.forbidden();
        }
        return row;
    }

    /** 恢复成旧的一版：复制一份当成新的一版，中间那些都还在 */
    History restore(UUID attachmentId, UUID userId, int number) {
        var row = changeable(attachmentId, userId);
        if (number != row.version()) {
            var old = service.atVersion(row, number);
            try {
                add(row, userId, service.copyFile(old.objectKey(), new ArrayList<>()), old.size());
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        }
        return history(attachmentId, userId);
    }

    /**
     * 编辑器存回来的文件变成新的一版。和现在这一版一模一样就不加（回调重发时也走到这里）。
     * 改的时候消息撤回了：丢掉，返回 false。
     */
    boolean save(UUID attachmentId, UUID editorId, Path file) throws IOException {
        var row = attachments.find(attachmentId).filter(a -> a.messageId() != null).orElse(null);
        if (row == null) {
            return false;
        }
        long size = Files.size(file);
        if (size == row.size() && same(row, file)) {
            return false;
        }
        var key = storage.newKey();
        try (var in = Files.newInputStream(file)) {
            storage.store(key, in, DocumentPreviews.MAX_PDF_BYTES);
        }
        return add(row, editorId, key, size);
    }

    private boolean same(AttachmentRow row, Path file) throws IOException {
        try (var now = storage.open(row.objectKey()); var next = Files.newInputStream(file)) {
            var a = new byte[64 * 1024];
            var b = new byte[64 * 1024];
            while (true) {
                int n = now.readNBytes(a, 0, a.length);
                int m = next.readNBytes(b, 0, b.length);
                if (n != m || !java.util.Arrays.equals(a, 0, n, b, 0, m)) {
                    return false;
                }
                if (n == 0) {
                    return true;
                }
            }
        }
    }

    private boolean add(AttachmentRow row, UUID by, String key, long size) {
        boolean added = false;
        try {
            added = changes.change(row.messageId(), () -> {
                if (!attachments.addVersion(row.id(), by, key, size)) {
                    return false;
                }
                service.deleteAfterCommit(attachments.pruneVersions(row.id(), KEEP));
                return true;
            });
        } finally {
            if (!added) {
                service.deleteQuietly(key, null);
            }
        }
        if (added) {
            log.info("attachment.version_added attachment={} size={}", row.id(), size);
        }
        return added;
    }

    private static String name(Map<UUID, app.chat.identity.UserSummary> people, UUID id) {
        var person = id == null ? null : people.get(id);
        return person == null ? null : person.displayName();
    }
}
