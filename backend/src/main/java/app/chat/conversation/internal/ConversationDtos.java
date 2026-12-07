package app.chat.conversation.internal;

import app.chat.conversation.MessageAttachments.Attachment;
import app.chat.conversation.internal.ConversationRepository.ConversationRow;
import app.chat.conversation.internal.MessageRepository.MessageRow;
import app.chat.conversation.internal.MessageRepository.Reaction;
import app.chat.shared.web.ApiException;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** 会话和消息接口的请求和响应，字段和 docs/api/openapi.yaml 一致。 */
final class ConversationDtos {

    private ConversationDtos() {
    }

    /** 名字最长 64、说明最长 200（去掉首尾空格后在 ConversationService 里查），和改频道设置（ChannelSettings）一致 */
    record CreateChannelRequest(@NotBlank @Size(max = 64) String name, @Size(max = 400) String topic,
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
                        List<UUID> memberIds, String postPolicy) {

        static Conversation of(ConversationRow row, List<UUID> memberIds) {
            return new Conversation(row.id(), row.teamId(), row.type(), row.name(), row.topic(), row.isPrivate(),
                row.isDefault(), row.lastSeq(), row.lastReadSeq(), row.unreadCount(), row.mentionCount(),
                row.pinned(), row.pinPosition(), row.notifyLevel(), row.lastMessageAt(),
                memberIds == null ? List.of() : memberIds, row.postPolicy());
        }
    }

    /**
     * 改频道设置（PATCH /api/conversations/{id}），只改带了的字段：name、postPolicy 为 null 表示不改；
     * topic 带了 null 或空字符串是清空，所以要分清「没带」（hasTopic = false）和「带了 null」，从原始 JSON 读。
     */
    record ChannelSettings(String name, boolean hasTopic, String topic, String postPolicy) {

        static final int MAX_NAME = 64;
        static final int MAX_TOPIC = 200;

        /** 检查并整理请求：去掉首尾空格；名字 1–64 个字，说明最多 200 字，postPolicy 只能是 everyone 或 leaders。 */
        static ChannelSettings from(Map<String, Object> body) {
            String name = null;
            if (body.containsKey("name")) {
                if (!(body.get("name") instanceof String raw) || raw.isBlank()) {
                    throw ApiException.invalidField("name", "required", "A channel needs a name");
                }
                name = raw.strip();
                if (name.length() > MAX_NAME) {
                    throw ApiException.invalidField("name", "length", "Names are at most 64 characters");
                }
            }
            String topic = null;
            boolean hasTopic = body.containsKey("topic");
            if (hasTopic && body.get("topic") != null) {
                if (!(body.get("topic") instanceof String raw)) {
                    throw ApiException.invalidField("topic", "invalid", "The description must be text");
                }
                topic = raw.isBlank() ? null : raw.strip();
                if (topic != null && topic.length() > MAX_TOPIC) {
                    throw ApiException.invalidField("topic", "length", "Descriptions are at most 200 characters");
                }
            }
            String postPolicy = null;
            if (body.containsKey("postPolicy")) {
                if (!(body.get("postPolicy") instanceof String raw) || !POST_POLICIES.contains(raw)) {
                    throw ApiException.invalidField("postPolicy", "invalid", "Use everyone or leaders");
                }
                postPolicy = raw;
            }
            return new ChannelSettings(name, hasTopic, topic, postPolicy);
        }
    }

    static final Set<String> POST_POLICIES = Set.of("everyone", "leaders");

    /** 频道设置变了，推给频道所有成员（conversation.changed）。 */
    record ChannelChanged(String name, String topic, String postPolicy) {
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

    /**
     * 系统消息的内容。type：renamed（小群改名，name 为空表示名字被清除）、channel_renamed（频道改名，name 是新名字）、
     * topic_changed（改了频道说明，不带内容）、post_policy_changed（开关公告模式，postPolicy 是新的值）。
     * member_joined / member_left（有人加入或离开团队，写在默认频道里，userId 是那个人）。
     * name 总是有这个字段（可能是 null）；postPolicy 只有 post_policy_changed 才有；userId 只有 member_* 才有。
     */
    record SystemEvent(String type, String name,
                       @JsonInclude(JsonInclude.Include.NON_NULL)
                       String postPolicy,
                       @JsonInclude(JsonInclude.Include.NON_NULL)
                       UUID userId) {

        SystemEvent(String type, String name) {
            this(type, name, null, null);
        }

        SystemEvent(String type, String name, String postPolicy) {
            this(type, name, postPolicy, null);
        }

        static SystemEvent member(String type, UUID userId) {
            return new SystemEvent(type, null, null, userId);
        }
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
