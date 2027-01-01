package app.chat.file.internal;

import app.chat.conversation.AttachmentChanges;
import app.chat.file.FileStorage;
import java.io.IOException;
import java.nio.file.Files;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 聊天里的图片、视频默认只留压缩版（ADR-0045，像 Telegram）：压缩版做好 7 天后，原片换成它，省硬盘。
 * 勾了「原图」的、没有压缩版的不动；存到「文件」里的是另一个名字，也不受影响。
 *
 * <p>删了不能恢复，所以换之前先看压缩版在不在、大小对不对，不对就一直留着原片。
 * 换的时候消息占一个新号、推给大家（和在线编辑存新版一样），大家看到的大小、下载到的都是压缩版。日志不记文件名（ADR-0011）。
 */
@Component
class Originals {

    private static final Logger log = LoggerFactory.getLogger(Originals.class);
    /** 一次最多换几个：每换一个都要推一次，刚上线那次以前的都到期，分几次做 */
    static final int BATCH = 200;

    private final AttachmentRepository attachments;
    private final AttachmentService service;
    private final AttachmentChanges changes;
    private final FileStorage storage;

    Originals(AttachmentRepository attachments, AttachmentService service, AttachmentChanges changes, FileStorage storage) {
        this.attachments = attachments;
        this.service = service;
        this.changes = changes;
        this.storage = storage;
    }

    @Scheduled(initialDelayString = "PT15M", fixedDelayString = "PT1H")
    void dropExpired() {
        int dropped = 0;
        long freed = 0;
        for (var due : attachments.originalsDue(BATCH)) {
            try {
                if (!stored(due)) {
                    log.warn("original.kept id={} reason=compressed_copy_missing", due.id());
                    attachments.keepOriginal(due.id());
                } else if (changes.change(due.messageId(), () -> {
                    var old = attachments.dropOriginal(due.id());
                    service.deleteAfterCommit(old);
                    return !old.isEmpty();
                })) {
                    dropped++;
                    freed += due.size() - due.playSize();
                }
            } catch (IOException | RuntimeException e) {
                // 一个出错不耽误别的，下个小时再试
                log.warn("original.drop_failed id={} reason={}", due.id(), e.getClass().getSimpleName());
            }
        }
        if (dropped > 0) {
            log.info("original.dropped files={} bytes={}", dropped, freed);
        }
    }

    /** 压缩版真的存着，而且是完整的 */
    private boolean stored(AttachmentRepository.DueOriginal due) throws IOException {
        var path = storage.localPath(due.playKey());
        if (path != null) {
            return due.playSize() > 0 && Files.isRegularFile(path) && Files.size(path) == due.playSize();
        }
        try (var in = storage.open(due.playKey())) {
            return in.read() >= 0;
        }
    }
}
