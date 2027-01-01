package app.chat.conversation;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 消息上的附件。接口在会话模块，由文件模块实现：文件模块要用 {@link ConversationAccess} 检查下载权限，
 * 会话模块要在消息里带上附件，这样依赖只有「文件 → 会话」一个方向，模块之间没有环。
 */
public interface MessageAttachments {

    /** 一条消息最多带几个附件 */
    int MAX_PER_MESSAGE = 10;

    /**
     * 发消息时把已经上传好的附件挂到这条消息上，在发消息的同一个事务里调用。
     * 附件必须是这个人在这个会话里上传、还没挂到别的消息上的，否则抛 400 invalid_attachment，整条消息不会发出。
     * keepOriginals 是勾了「原图」：图片、视频的原片一直留着，不换成压缩版（ADR-0045）。
     */
    void attach(UUID messageId, UUID conversationId, UUID senderId, List<UUID> attachmentIds, boolean keepOriginals);

    /**
     * 转发消息时把原消息的附件复制一份挂到新消息上（在发消息的同一个事务里调用）：文件本身和缩略图都另存一份、
     * 生成新记录，所以以后撤回其中一条，另一条的附件不受影响。新附件属于 uploaderId（转发的人）和目标会话。
     * 事务回滚时新存的文件会被清掉。only 不为空时只复制原消息里的这一个附件（转发一张图）。
     */
    void copyToMessage(UUID fromMessageId, UUID toMessageId, UUID toConversationId, UUID uploaderId, UUID only);

    /** 一批消息的附件，按上传时的顺序。没有附件的消息不在结果里。 */
    Map<UUID, List<Attachment>> forMessages(Collection<UUID> messageIds);

    /**
     * 引用文件里的一个位置（ADR-0038）：page（第几页），或者 sheet 加 cell（「B2」）。文件必须是这个会话里发过的，
     * 而且能这样看，version 是第几版（不写是最新的，ADR-0039），否则抛 400 invalid_quote。返回要存进消息的内容；格子里的字由服务器自己读，不用调用方给。
     */
    FileQuote quote(UUID conversationId, UUID attachmentId, Integer version, Integer page, String sheet, String cell);

    /** 被引用的文件；撤回了的不在结果里 */
    Map<UUID, QuotedFile> quoted(Collection<UUID> attachmentIds);

    /** 存在消息里的引用：第几版（ADR-0039 以前存的没有，都是第一版）、第几页，或者哪张工作表的哪一格、当时格子里的字（可能是 null） */
    record FileQuote(UUID attachmentId, Integer version, Integer page, String sheet, String cell, String text) {
    }

    /** 被引用的文件：文件信息、在哪条消息里、谁发的、什么时候 */
    record QuotedFile(Attachment attachment, UUID messageId, UUID senderId, Instant sentAt) {
    }

    /** 撤回消息时删掉它的附件（记录马上删，硬盘上的文件等事务提交后删）。 */
    void removeForMessage(UUID messageId);

    /**
     * 消息里显示的附件信息。width / height 是图片的，或者截了封面的视频的（画面转正后）。
     * durationMs 不为空就是语音消息（录音的那一端量好的时长）；waveform 是播放条上竖条的高低，每格一个 0–9 的数字。
     * 视频截了封面时 thumbnail 为 true（缩略图就是封面），videoMs 是视频的时长（量不出来是 null）。
     * round 为 true 是圆形视频消息（手机上按住录的正方形小视频，聊天里画成圆）。
     * version 是第几版：在聊天里编辑过就大于 1（ADR-0039），editedBy、editedAt 是最新这一版谁改的、什么时候。
     * originalUntil 是图片、视频的原片留到什么时候（没有期限是 null）；compressed 为 true 是已经换成压缩版了（ADR-0045）。
     */
    record Attachment(UUID id, String fileName, String mimeType, long size, Integer width, Integer height,
                      boolean image, boolean thumbnail, Integer durationMs, String waveform, Integer videoMs,
                      boolean round, int version, @JsonInclude(JsonInclude.Include.NON_NULL) UUID editedBy,
                      @JsonInclude(JsonInclude.Include.NON_NULL) Instant editedAt, boolean compressed,
                      @JsonInclude(JsonInclude.Include.NON_NULL) Instant originalUntil) {

        public boolean voice() {
            return durationMs != null;
        }
    }
}
