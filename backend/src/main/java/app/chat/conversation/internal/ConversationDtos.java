package app.chat.conversation.internal;

import app.chat.conversation.MessageAttachments.Attachment;
import app.chat.conversation.internal.ConversationRepository.ConversationRow;
import app.chat.conversation.internal.MessageRepository.MessageRow;
import app.chat.conversation.internal.MessageRepository.Reaction;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** 会话和消息接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class ConversationDtos {

    private ConversationDtos() {
    }

    record CreateChannelRequest(@NotBlank @Size(max = 80) String name, @Size(max = 250) String topic,
                                Boolean isPrivate) {
    }

    record DirectRequest(@NotEmpty @Size(max = 8) List<@NotNull UUID> userIds) {
    }

    record AddMembersRequest(@NotEmpty @Size(max = 50) List<@NotNull UUID> userIds) {
    }

    /** body 可以为空，但这时至少要有一个附件（在 MessageService 里检查） */
    record SendRequest(@NotNull UUID clientMsgId, @NotNull @Size(max = 4000) String body, UUID replyToId,
                       @Size(max = 50) List<@NotNull UUID> mentionIds, Boolean mentionsAll,
                       @Size(max = 10) List<@NotNull UUID> attachmentIds) {
    }

    record EditRequest(@NotBlank @Size(max = 4000) String body, @Size(max = 50) List<@NotNull UUID> mentionIds,
                       Boolean mentionsAll) {
    }

    record ReactionRequest(@NotBlank @Size(max = 16) String emoji) {
    }

    record PinRequest(@NotNull Boolean pinned, UUID afterId) {
    }

    /** all：每条都提醒；mentions：只在 @我 时提醒；none：不提醒（未读数照常） */
    record NotifyRequest(@NotNull @Pattern(regexp = "all|mentions|none") String level) {
    }

    record ReadRequest(@NotNull @PositiveOrZero Long seq) {
    }

    record Conversation(UUID id, UUID teamId, String type, String name, String topic, boolean isPrivate,
                        boolean isDefault, long lastSeq, long lastReadSeq, long unreadCount, long mentionCount,
                        boolean pinned, Double pinPosition, String notifyLevel, Instant lastMessageAt,
                        List<UUID> memberIds) {

        static Conversation of(ConversationRow row, List<UUID> memberIds) {
            return new Conversation(row.id(), row.teamId(), row.type(), row.name(), row.topic(), row.isPrivate(),
                row.isDefault(), row.lastSeq(), row.lastReadSeq(), row.unreadCount(), row.mentionCount(),
                row.pinned(), row.pinPosition(), row.notifyLevel(), row.lastMessageAt(),
                memberIds == null ? List.of() : memberIds);
        }
    }

    /** 回复里引用的原消息：谁发的、开头一段。撤回了的话 body 为空、deleted 为 true，不再露出内容 */
    record ReplyPreview(UUID id, UUID senderId, String body, boolean deleted) {

        static final int MAX = 200;

        static ReplyPreview of(MessageRow row) {
            if (row.deleted()) {
                return new ReplyPreview(row.id(), row.senderId(), "", true);
            }
            var body = row.body().length() > MAX ? row.body().substring(0, MAX) : row.body();
            return new ReplyPreview(row.id(), row.senderId(), body, false);
        }
    }

    record Message(UUID id, UUID conversationId, long seq, long updatedSeq, UUID senderId, UUID clientMsgId,
                   String body, UUID replyToId, ReplyPreview replyTo, List<UUID> mentionIds,
                   boolean mentionsAll, List<Reaction> reactions, List<Attachment> attachments, Instant editedAt,
                   Instant deletedAt, Instant createdAt, CallInfo call, SystemEvent systemEvent) {

        static Message of(MessageRow row, ReplyPreview replyTo, List<UUID> mentionIds, List<Reaction> reactions,
                          List<Attachment> attachments) {
            return new Message(row.id(), row.conversationId(), row.seq(), row.updatedSeq(), row.senderId(),
                row.clientMsgId(), row.body(), row.replyToId(), replyTo,
                mentionIds == null ? List.of() : mentionIds, row.mentionsAll(),
                reactions == null ? List.of() : reactions, attachments == null ? List.of() : attachments,
                row.editedAt(), row.deletedAt(), row.createdAt(), row.callInfo(), row.systemEvent());
        }
    }

    /** 通话记录消息里的通话信息（普通消息没有） */
    record CallInfo(UUID callId, String kind, UUID callerId, boolean answered, String endReason, int durationSeconds,
                    int participantCount) {
    }

    /** 系统消息的内容：type 目前只有 renamed（小群改名），name 为空表示名字被清除。 */
    record SystemEvent(String type, String name) {
    }

    /** name 为空或只有空格就是清除名字 */
    record RenameRequest(@Size(max = 64) String name) {
    }

    record Renamed(String name) {
    }

    record MessagePage(List<Message> messages, boolean hasMore, Long syncSeq) {
    }

    record ReadUpdated(long lastReadSeq) {
    }

    record MembersChanged(List<UUID> memberIds) {
    }
}
