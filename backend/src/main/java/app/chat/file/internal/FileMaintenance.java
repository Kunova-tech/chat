package app.chat.file.internal;

import app.chat.conversation.ChannelEvents.ChannelDeleted;
import app.chat.conversation.ChannelEvents.ChatDeleted;
import app.chat.identity.UserEvents.CompanyDeleting;
import app.chat.team.TeamEvents.TeamDeleted;
import java.time.Duration;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/** 删掉没人要的文件：上传了 24 小时还没发出去的附件、没传完的分片上传；团队、频道删除时里面的所有文件。 */
@Configuration
@EnableScheduling
class FileMaintenance {

    private static final Logger log = LoggerFactory.getLogger(FileMaintenance.class);
    static final Duration UNCLAIMED_FOR = Duration.ofHours(24);

    private final AttachmentService attachments;
    private final UploadSessions uploads;

    FileMaintenance(AttachmentService attachments, UploadSessions uploads) {
        this.attachments = attachments;
        this.uploads = uploads;
    }

    /** 分片上传 24 小时没动静的，连同传了一半的内容删掉 */
    @Scheduled(initialDelayString = "PT12M", fixedDelayString = "PT1H")
    void deleteAbandonedUploads() {
        int removed = uploads.cleanup();
        if (removed > 0) {
            log.info("upload.cleanup files={}", removed);
        }
    }

    /** 团队删除前（同一个事务里）记下文件，事务提交后删 */
    @EventListener
    void on(TeamDeleted event) {
        attachments.deleteAfterCommit(attachments.keysForTeam(event.teamId()));
    }

    /**
     * 删公司前（同一个事务里，账号还在）记下这家公司的人上传的所有文件，事务提交后删。
     * 和团队、群解散那几条有重叠也没关系：删的时候文件不在就跳过
     */
    @EventListener
    void on(CompanyDeleting event) {
        if (!event.userIds().isEmpty()) {
            attachments.deleteAfterCommit(attachments.keysForUploaders(event.userIds()));
        }
    }

    /** 频道删除前（同一个事务里）记下文件，事务提交后删 */
    @EventListener
    void on(ChannelDeleted event) {
        attachments.deleteAfterCommit(attachments.keysForConversation(event.conversationId()));
    }

    /** 群解散前（同一个事务里）记下文件，事务提交后删 */
    @EventListener
    void on(ChatDeleted event) {
        attachments.deleteAfterCommit(attachments.keysForConversation(event.conversationId()));
    }

    @Scheduled(initialDelayString = "PT10M", fixedDelayString = "PT1H")
    void deleteUnclaimed() {
        var keys = attachments.deleteUnclaimedBefore(Instant.now().minus(UNCLAIMED_FOR));
        if (!keys.isEmpty()) {
            log.info("attachment.cleanup files={}", keys.size());
        }
        attachments.deleteAfterCommit(keys);
    }
}
