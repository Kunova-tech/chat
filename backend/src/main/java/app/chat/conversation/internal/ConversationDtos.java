package app.chat.conversation.internal;

import app.chat.conversation.MeetingCards;
import app.chat.conversation.MessageAttachments;
import app.chat.conversation.MessageAttachments.Attachment;
import app.chat.conversation.internal.ConversationRepository.ConversationRow;
import app.chat.conversation.internal.MessageRepository.MessageRow;
import app.chat.conversation.internal.MessageRepository.Reaction;
import app.chat.shared.tally.SharedTally;
import app.chat.shared.web.ApiException;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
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
    /**
     * isPrivate 不带算标准频道（团队全员）；memberIds 只对私密频道有用：除了自己还拉谁进来。
     * icon 是一个表情当频道图标，可以不带（图片图标建好以后再传）
     */
    record CreateChannelRequest(@NotBlank @Size(max = 64) String name, @Size(max = 400) String topic,
                                Boolean isPrivate, @Size(max = 200) List<@NotNull UUID> memberIds,
                                @Size(max = 32) String icon) {
    }

    record DirectRequest(@NotEmpty @Size(max = 8) List<@NotNull UUID> userIds) {
    }

    /** 新建群组：一定要有群名，同样的人也能建多个（不按成员去重）。userIds 是除了自己以外的人 */
    record CreateGroupRequest(@NotBlank @Size(max = 64) String name,
                              @NotEmpty @Size(max = 50) List<@NotNull UUID> userIds) {
    }

    record AddMembersRequest(@NotEmpty @Size(max = 50) List<@NotNull UUID> userIds) {
    }

    /** 一条消息最多几个字。和 messages 表的检查（V90）、前端 chat/messageLimit.ts 一起改。 */
    static final int MAX_BODY = 20_000;

    /**
     * body 可以为空，但这时至少要有一个附件（在 MessageService 里检查）。
     * 带 stickerId 就是发贴纸：正文要为空、不能带附件。
     * linkPreview：正文里有网址时要不要带卡片，不写就是要（输入框里点了 × 就是 false）。
     * keepOriginals：附件里图片、视频的原片一直留着（「原图」，ADR-0045），不写就是 7 天后只留压缩版。
     */
    record SendRequest(@NotNull UUID clientMsgId, @NotNull @Size(max = MAX_BODY) String body, UUID replyToId,
                       @Size(max = 50) List<@NotNull UUID> mentionIds, Boolean mentionsAll,
                       @Size(max = 10) List<@NotNull UUID> attachmentIds, UUID stickerId, Boolean linkPreview,
                       @Valid FileQuoteRequest fileQuote, @Valid WorkCard workCard, Boolean keepOriginals) {
    }

    /**
     * 跟着问题一起发的工作卡片（「问 Head」，ADR-0044）：发的时候那项工作的样子，由发的人的页面给，按原样存进消息，以后不跟着变。
     * priority 是 urgent / important / normal，或者自己加的优先级的名字；status 是状态的代号，前端按界面语言显示。
     */
    record WorkCard(@NotNull UUID itemId, @NotBlank @Size(max = 200) String title, @NotBlank @Size(max = 60) String priority,
                    @NotNull @Pattern(regexp = "#[0-9a-fA-F]{6}") String color,
                    @NotNull @Pattern(regexp = "[a-zA-Z]{1,20}") String status,
                    @NotNull @Pattern(regexp = "\\d{4}-\\d{2}-\\d{2}") String due,
                    @JsonInclude(JsonInclude.Include.NON_NULL) @Size(max = 5000) String content,
                    @JsonInclude(JsonInclude.Include.NON_NULL) @Size(max = 500) String returnReason,
                    @JsonInclude(JsonInclude.Include.NON_NULL) @Size(max = 20) List<@NotNull @Size(max = 200) String> files) {
    }

    /** 引用文件里的一个位置：version 是第几版（不写是最新的），page，或者 sheet 加 cell（「B2」） */
    record FileQuoteRequest(@NotNull UUID attachmentId, Integer version, Integer page, @Size(max = 100) String sheet,
                            @Size(max = 10) String cell) {
    }

    /**
     * 消息里引用的文件位置（ADR-0038）：第几页，或者哪张工作表的哪一格、当时格子里的字（空格子没有）。
     * 文件撤回了 attachment 是 null，也不再给别的内容。
     */
    record FileQuote(@JsonInclude Attachment attachment,
                     @JsonInclude(JsonInclude.Include.NON_NULL) UUID messageId,
                     @JsonInclude(JsonInclude.Include.NON_NULL) UUID senderId,
                     @JsonInclude(JsonInclude.Include.NON_NULL) Instant sentAt,
                     @JsonInclude(JsonInclude.Include.NON_NULL) Integer version,
                     @JsonInclude(JsonInclude.Include.NON_NULL) Integer page,
                     @JsonInclude(JsonInclude.Include.NON_NULL) String sheet,
                     @JsonInclude(JsonInclude.Include.NON_NULL) String cell,
                     @JsonInclude(JsonInclude.Include.NON_NULL) String text) {

        static FileQuote of(MessageAttachments.FileQuote saved, MessageAttachments.QuotedFile file) {
            if (saved == null) {
                return null;
            }
            return file == null ? new FileQuote(null, null, null, null, null, null, null, null, null)
                : new FileQuote(file.attachment(), file.messageId(), file.senderId(), file.sentAt(),
                    saved.version() == null ? 1 : saved.version(), saved.page(),
                    saved.sheet(), saved.cell(), saved.text());
        }
    }

    /**
     * 链接卡片（消息里的 linkPreview，也是 GET /api/link-previews 的结果）：服务器从网页上读到的标题、简介、网站名和一张图。
     * title、description 至少有一个，只有没开放的 Google 文件两个都没有；siteName、image 可能是 null。image.url 是缩小过的图（最长边 720）
     */
    record LinkPreview(String url, String title, String description, String siteName, Image image) {

        record Image(String url, int width, int height) {
        }
    }

    /** 贴纸消息里的贴纸：发出时的样子，贴纸后来被删、包被删也照样显示。 */
    record StickerInfo(UUID id, UUID packId, String url, int width, int height, String emoji) {
    }

    record EditRequest(@NotBlank @Size(max = MAX_BODY) String body, @Size(max = 50) List<@NotNull UUID> mentionIds,
                       Boolean mentionsAll) {
    }

    record ReactionRequest(@NotBlank @Size(max = 16) String emoji) {
    }

    record PinRequest(@NotNull Boolean pinned, UUID afterId) {
    }

    /** all：每条都提醒；mentions：只在 @我 时提醒；none：不提醒（未读数照常） */
    /** 「最近」的新顺序：从上到下的聊天 id，最多 1000 个 */
    record RecentOrderRequest(@NotNull @Size(max = 1000) List<@NotNull UUID> ids) {
    }

    /** chats.order 事件：「最近」现在手动排的顺序，空数组就是回到按时间排 */
    record RecentOrder(List<UUID> ids) {
    }

    /** channels.order 事件：这个团队的「频道」现在手动排的顺序，空数组就是回到默认顺序 */
    record ChannelOrder(UUID teamId, List<UUID> ids) {
    }

    /** topics.order 事件：自己给这个频道的话题排的顺序 */
    record TopicOrder(UUID channelId, List<UUID> ids) {
    }

    record NotifyRequest(@NotNull @Pattern(regexp = "all|mentions|none") String level) {
    }

    /** 读到第几条。late：当时没报上、后来补报的（断网、服务器在更新） */
    record ReadRequest(@NotNull @PositiveOrZero Long seq, Boolean late) {
    }

    /** 标为未读：从这条消息开始算未读 */
    record UnreadRequest(@NotNull UUID messageId) {
    }

    /** 转发：最多 10 个目标会话（重复的只算一个）；给了 attachmentId 就只转这条消息里的这一个附件（看大图时转发一张图）；batchId 同一次转发重试时不变，已经发成的不再发 */
    record ForwardRequest(@NotEmpty @Size(max = 10) List<@NotNull UUID> conversationIds, UUID attachmentId,
                          UUID batchId) {
    }

    record ForwardResult(List<Message> messages) {
    }

    /** 转发的消息来自谁、哪个会话；转发的转发还是指向最早的那条 */
    record ForwardedFrom(UUID senderId, UUID conversationId) {
    }

    /**
     * 会话顶部的置顶横幅：excerpt 是消息开头一段（没有文字就是第一个附件的文件名；贴纸是它配的 emoji），
     * sticker 表示是贴纸消息；seq 用来跳到那条消息
     */
    record PinnedMessage(UUID messageId, long seq, UUID senderId, String excerpt, Instant createdAt, UUID pinnedBy,
                         boolean sticker) {
    }

    /** conversation.pins 事件：这个会话现在的置顶（最新置顶的在前） */
    record PinsChanged(List<PinnedMessage> pinnedMessages) {
    }

    record Conversation(UUID id, UUID teamId, String type, String name, String topic, boolean isPrivate,
                        boolean isDefault, long lastSeq, long lastReadSeq, long unreadCount, long mentionCount,
                        boolean pinned, Double pinPosition, String notifyLevel, Instant lastMessageAt,
                        List<UUID> memberIds, String postPolicy, Double recentPosition,
                        @JsonInclude(JsonInclude.Include.NON_NULL)
                        List<PinnedMessage> pinnedMessages, String iconUrl, UUID createdBy, long clearedSeq,
                        UUID ownerId, List<UUID> adminIds, String managePolicy, UUID parentId, String parentName,
                        String topicIcon, boolean closed, String topicPolicy, boolean workgroup,
                        UUID channelId, String channelName, boolean parentWorkgroup, LastMessage lastMessage) {

        /**
         * pinnedMessages 只有单个会话的接口才带，会话列表里没有（为 null，不输出）。
         * ownerId（群主）、adminIds（群管理员）只对小群有意义，私聊和频道是 null 和空列表；managePolicy 私聊和频道总是 everyone。
         * parentId、parentName：频道下面的话题指向所属频道和它现在的名字，别的都是 null；topicIcon、closed 只对话题有意义，topicPolicy 只对频道有意义。
         * workgroup：频道里的工作组（ADR-0035，也有 parentId），成员由频道主单独选；别的都是 false。
         * channelId、channelName：话题、工作组、子话题最上面的频道（ADR-0037），频道和聊天是 null；子话题的 parentId 是上一级的话题或工作组，
         * 和 channelId 不一样。parentWorkgroup：是工作组里的子话题，只有工作组的人看得到
         */
        static Conversation of(ConversationRow row, List<UUID> memberIds) {
            return new Conversation(row.id(), row.teamId(), row.type(), row.name(), row.topic(), row.isPrivate(),
                row.isDefault(), row.lastSeq(), row.lastReadSeq(), row.unreadCount(), row.mentionCount(),
                row.pinned(), row.pinPosition(), row.notifyLevel(), row.lastMessageAt(),
                memberIds == null ? List.of() : memberIds, row.postPolicy(), row.recentPosition(), null,
                GroupIconStorage.url(row.id(), row.iconKey()), row.createdBy(), row.clearedSeq(),
                row.ownerId(), row.adminIds(), row.managePolicy(), row.parentId(), row.parentName(), row.topicIcon(), row.closed(),
                row.topicPolicy(), row.isWorkgroup(), row.channelId(), row.channelName(), row.parentWorkgroup(),
                LastMessage.of(row.lastMessage()));
        }

        Conversation withPins(List<PinnedMessage> pins) {
            return new Conversation(id, teamId, type, name, topic, isPrivate, isDefault, lastSeq, lastReadSeq,
                unreadCount, mentionCount, pinned, pinPosition, notifyLevel, lastMessageAt, memberIds, postPolicy,
                recentPosition, pins, iconUrl, createdBy, clearedSeq, ownerId, adminIds, managePolicy, parentId,
                parentName, topicIcon, closed, topicPolicy, workgroup, channelId, channelName, parentWorkgroup,
                lastMessage);
        }
    }

    /**
     * 会话列表里名字下面那一句（像微信、Telegram）：最后一条消息是谁发的、什么样的、开头一段字。
     * kind：text 文字，file 文件或图片（text 是第一个文件名），sticker 贴纸（text 是它配的 emoji），
     * round 圆形视频消息（text 是时长，像 0:12；量不出来是空的），
     * call 通话记录，system 系统消息（改名、进出），deleted 已撤回；后三种 text 是空的。seq 是那条消息的号（编辑、撤回时对得上）
     */
    record LastMessage(long seq, UUID senderId, String kind, String text) {

        static final int MAX = 80;

        /** 时长写成 0:12、1:05（四舍五入到秒，不到一秒算一秒） */
        static String clock(int ms) {
            int seconds = Math.max(1, Math.round(ms / 1000f));
            return seconds / 60 + ":" + String.format("%02d", seconds % 60);
        }

        static LastMessage of(ConversationRepository.LastMessageRow row) {
            if (row == null) {
                return null;
            }
            if (row.deleted()) {
                return new LastMessage(row.seq(), row.senderId(), "deleted", "");
            }
            if (row.system() && "meeting_scheduled".equals(row.systemType())) {
                // 会议卡片：列表里写「[会议] 标题」，算组织者发的
                return new LastMessage(row.seq(), row.senderId(), "meeting", row.systemName() == null ? "" : row.systemName());
            }
            if (row.system() && "file_updated".equals(row.systemType())) {
                return new LastMessage(row.seq(), row.senderId(), "file", row.systemName() == null ? "" : row.systemName());
            }
            if (row.system()) {
                return new LastMessage(row.seq(), row.senderId(), "system", "");
            }
            if (row.call()) {
                return new LastMessage(row.seq(), row.senderId(), "call", "");
            }
            if (row.sticker()) {
                return new LastMessage(row.seq(), row.senderId(), "sticker", row.stickerEmoji() == null ? "" : row.stickerEmoji());
            }
            var text = InlineImages.plain(row.body()).strip().replaceAll("\\s+", " ");
            if (text.isEmpty() && row.roundMs() != null) {
                return new LastMessage(row.seq(), row.senderId(), "round", row.roundMs() > 0 ? clock(row.roundMs()) : "");
            }
            if (text.isEmpty()) {
                return new LastMessage(row.seq(), row.senderId(), "file", row.fileName() == null ? "" : row.fileName());
            }
            if (text.codePointCount(0, text.length()) > MAX) {
                text = text.substring(0, text.offsetByCodePoints(0, MAX)) + "…";
            }
            return new LastMessage(row.seq(), row.senderId(), "text", text);
        }
    }

    /**
     * 改频道设置（PATCH /api/conversations/{id}），只改带了的字段：name、postPolicy 为 null 表示不改；
     * topic 带了 null 或空字符串是清空，所以要分清「没带」（hasTopic = false）和「带了 null」，从原始 JSON 读。
     * 话题（V42）另有 icon（一个表情，null 是去掉，同样分「没带」）、closed；频道另有 topicPolicy（谁能开话题）。
     */
    record ChannelSettings(String name, boolean hasTopic, String topic, String postPolicy,
                           boolean hasIcon, String icon, Boolean closed, String topicPolicy) {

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
            boolean hasIcon = body.containsKey("icon");
            String icon = null;
            if (hasIcon && body.get("icon") != null) {
                if (!(body.get("icon") instanceof String raw)) {
                    throw ApiException.invalidField("icon", "invalid", "The icon must be one emoji");
                }
                icon = raw.isBlank() ? null : raw;
                if (icon != null && !ReactionEmoji.isValid(icon)) {
                    throw ApiException.invalidField("icon", "invalid", "The icon must be one emoji");
                }
            }
            Boolean closed = null;
            if (body.containsKey("closed")) {
                if (!(body.get("closed") instanceof Boolean raw)) {
                    throw ApiException.invalidField("closed", "invalid", "Use true or false");
                }
                closed = raw;
            }
            String topicPolicy = null;
            if (body.containsKey("topicPolicy")) {
                if (!(body.get("topicPolicy") instanceof String raw) || !TOPIC_POLICIES.contains(raw)) {
                    throw ApiException.invalidField("topicPolicy", "invalid", "Use everyone or managers");
                }
                topicPolicy = raw;
            }
            return new ChannelSettings(name, hasTopic, topic, postPolicy, hasIcon, icon, closed, topicPolicy);
        }
    }

    static final Set<String> POST_POLICIES = Set.of("everyone", "leaders");
    static final Set<String> TOPIC_POLICIES = Set.of("everyone", "managers");

    /** 频道（或话题）设置变了、频道主换人了，推给所有成员（conversation.changed）。createdBy 是现在管它的人 */
    record ChannelChanged(String name, String topic, String postPolicy, String topicIcon, boolean closed,
                          String topicPolicy, UUID createdBy) {

        static ChannelChanged of(Conversation c) {
            return new ChannelChanged(c.name(), c.topic(), c.postPolicy(), c.topicIcon(), c.closed(), c.topicPolicy(),
                c.createdBy());
        }

        /** 给不在频道里的人：只有名字，别的都是默认值（不把说明、频道主这些告诉他们） */
        static ChannelChanged nameOnly(String name) {
            return new ChannelChanged(name, null, "everyone", null, false, "everyone", null);
        }
    }

    /** 在频道下面开话题：名字必填，icon 是一个表情或不带 */
    record CreateTopicRequest(@NotBlank @Size(max = 64) String name, @Size(max = 32) String icon) {
    }

    /** 新建工作组（ADR-0035）：名字、图标和话题一样；memberIds 是除了自己还拉谁（得是团队里的人，不用在频道里） */
    record CreateWorkgroupRequest(@NotBlank @Size(max = 64) String name, @Size(max = 32) String icon,
                                  @Size(max = 200) List<UUID> memberIds) {
    }

    /**
     * 回复里引用的原消息：谁发的、开头一段。撤回了的话 body 为空、deleted 为 true，不再露出内容。
     * 引用的是贴纸时 sticker 是那张贴纸（显示一个小图），body 为空；别的时候没有这个字段。
     * 原消息带附件时 attachment 是它的第一个附件（引用里显示图片、视频封面的小图或文件名）；没有附件、撤回了没有这个字段。
     */
    record ReplyPreview(UUID id, UUID senderId, String body, boolean deleted,
                        @JsonInclude(JsonInclude.Include.NON_NULL) StickerInfo sticker,
                        @JsonInclude(JsonInclude.Include.NON_NULL) Attachment attachment) {

        static final int MAX = 200;

        static ReplyPreview of(MessageRow row, List<Attachment> files) {
            if (row.deleted()) {
                return new ReplyPreview(row.id(), row.senderId(), "", true, null, null);
            }
            if (row.sticker() != null) {
                return new ReplyPreview(row.id(), row.senderId(), "", false, row.sticker(), null);
            }
            var first = files == null || files.isEmpty() ? null : files.getFirst();
            var text = InlineImages.plain(row.body()).strip();
            // 按码点切，不把表情（两个 char）从中间劈开
            var body = text.codePointCount(0, text.length()) > MAX
                ? text.substring(0, text.offsetByCodePoints(0, MAX)) : text;
            return new ReplyPreview(row.id(), row.senderId(), body, false, null, first);
        }
    }

    record Message(UUID id, UUID conversationId, long seq, long updatedSeq, UUID senderId, UUID clientMsgId,
                   String body, UUID replyToId, ReplyPreview replyTo, List<UUID> mentionIds,
                   boolean mentionsAll, List<Reaction> reactions, List<Attachment> attachments, Instant editedAt,
                   Instant deletedAt, Instant createdAt, CallInfo call, SystemEvent systemEvent,
                   ForwardedFrom forwardedFrom, StickerInfo sticker, Instant editableUntil, Instant recallableUntil,
                   LinkPreview linkPreview,
                   @JsonInclude(JsonInclude.Include.NON_NULL) FileQuote fileQuote,
                   @JsonInclude(JsonInclude.Include.NON_NULL) WorkCard workCard) {

        /** 发出后到这个时间为止还能编辑、撤回（服务器时间）。null：不能改（系统消息、已撤回）或不限时 */
        record Deadlines(Instant edit, Instant recall) {
            static final Deadlines NONE = new Deadlines(null, null);
        }

        static Message of(MessageRow row, ReplyPreview replyTo, List<UUID> mentionIds, List<Reaction> reactions,
                          List<Attachment> attachments, Deadlines deadlines, LinkPreview linkPreview,
                          FileQuote fileQuote) {
            return new Message(row.id(), row.conversationId(), row.seq(), row.updatedSeq(), row.senderId(),
                row.clientMsgId(), row.body(), row.replyToId(), replyTo,
                mentionIds == null ? List.of() : mentionIds, row.mentionsAll(),
                reactions == null ? List.of() : reactions, attachments == null ? List.of() : attachments,
                row.editedAt(), row.deletedAt(), row.createdAt(), row.callInfo(), row.systemEvent(),
                row.forwardedFrom(), row.sticker(), deadlines.edit(), deadlines.recall(), linkPreview, fileQuote,
                row.workCard());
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
     * message_pinned / message_unpinned（置顶、取消置顶，发送人是操作的人，messageId 是那条消息）。
     * group_members_added（有人把别人拉进小群，发送人是拉人的人，userIds 是被拉进来的人）、
     * group_member_left（有人退出小群，发送人是退出的人）。
     * 下面这些发送人都是操作的人，userId 是被操作的人：group_member_removed（被移出群）、group_owner_changed（成了新群主，
     * 群主退群自动转让时发送人是退群的人）、group_admin_added / group_admin_removed（设为、取消群管理员）。
     * group_locked / group_unlocked（打开、关闭「只有群主和管理员能改群名、图标、拉人」，不带内容）。
     * name 总是有这个字段（可能是 null）；postPolicy 只有 post_policy_changed 才有；userId 只有 member_* 和上面那几种 group_* 才有；
     * messageId 只有 message_pinned / message_unpinned 才有；userIds 只有 group_members_added 才有。
     * meeting_scheduled（日历里建了关联这里的会议，发送人是组织者）带 meeting：事件 id、标题、时间。
     * file_updated（有人往频道文件库传了新文件或新版本，发送人是传的人，ADR-0029）带 file：文件 id、名字、第几版、
     * 说明；changes 是合进这一条的新版本次数，files 是合进这一条的新文件个数。
     */
    record SystemEvent(String type, String name,
                       @JsonInclude(JsonInclude.Include.NON_NULL)
                       String postPolicy,
                       @JsonInclude(JsonInclude.Include.NON_NULL)
                       UUID userId,
                       @JsonInclude(JsonInclude.Include.NON_NULL)
                       UUID messageId,
                       @JsonInclude(JsonInclude.Include.NON_NULL)
                       List<UUID> userIds,
                       @JsonInclude(JsonInclude.Include.NON_NULL)
                       MeetingCards.Meeting meeting,
                       @JsonInclude(JsonInclude.Include.NON_NULL)
                       FileNotice file) {

        SystemEvent(String type, String name) {
            this(type, name, null, null, null, null, null, null);
        }

        SystemEvent(String type, String name, String postPolicy) {
            this(type, name, postPolicy, null, null, null, null, null);
        }

        static SystemEvent member(String type, UUID userId) {
            return new SystemEvent(type, null, null, userId, null, null, null, null);
        }

        static SystemEvent pin(String type, UUID messageId) {
            return new SystemEvent(type, null, null, null, messageId, null, null, null);
        }

        static SystemEvent groupMembersAdded(List<UUID> userIds) {
            return new SystemEvent("group_members_added", null, null, null, null, List.copyOf(userIds), null, null);
        }

        static SystemEvent meeting(MeetingCards.Meeting meeting) {
            return new SystemEvent("meeting_scheduled", meeting.title(), null, null, null, null, meeting, null);
        }

        static SystemEvent file(FileNotice file) {
            return new SystemEvent("file_updated", file.name(), null, null, null, null, null, file);
        }

        static SystemEvent groupMemberLeft() {
            return new SystemEvent("group_member_left", null);
        }
    }

    /**
     * 频道里的文件更新提醒（file_updated）：itemId 点了打开的文件（合了好几个新文件时是第一个），version 是现在第几版，
     * added 是新传的文件；changes 是合进这一条的新版本次数（没合过是 1），files 是新文件个数（没合过是 1）
     */
    record FileNotice(UUID itemId, String name, String mimeType, int version, String note, boolean added, int changes,
                      int files) {
    }

    /** 设群主：PUT /api/chats/{id}/owner */
    record OwnerRequest(@NotNull UUID userId) {
    }

    /** 改群设置：PATCH /api/chats/{id}。managePolicy：everyone 群里所有人能改群名、图标、拉人；admins 只有群主和管理员 */
    record GroupSettingsRequest(@NotNull @Pattern(regexp = "everyone|admins") String managePolicy) {
    }

    /** conversation.group 事件：小群的群主、管理员、锁定设置变了 */
    record GroupRolesChanged(UUID ownerId, List<UUID> adminIds, String managePolicy) {
    }

    /** name 为空或只有空格就是清除名字 */
    record RenameRequest(@Size(max = 64) String name) {
    }

    /** conversation.icon 事件：小群现在的图标地址，删掉了是 null */
    record IconChanged(String iconUrl) {
    }

    record Renamed(String name) {
    }

    /**
     * 一页消息。hiddenIds 只在补拉（after=）时有：自己（在别的设备上）删掉的消息，客户端拿掉；
     * clearedSeq 是自己清空聊天记录到的位置，号不超过它的消息客户端也拿掉（只对自己删除，V39）。
     */
    record MessagePage(List<Message> messages, boolean hasMore, Long syncSeq,
                       @JsonInclude(JsonInclude.Include.NON_NULL) List<UUID> hiddenIds, long clearedSeq) {
    }

    /**
     * 会话的「链接」分页里的一行：消息里发过的一个网址。excerpt 是那条消息的开头一段（和置顶横幅一样截断）。
     * 一条消息里有几个网址就有几行，同一页里挨着。title 是抓到过的网页标题（Google 文件就是文件名），没有是 null
     */
    record SharedLink(String url, UUID messageId, long seq, UUID senderId, Instant createdAt, String excerpt,
                      String title) {
    }

    /** 一页链接，新的在前。翻页：before 填这一页最后一个的 seq */
    record LinkPage(List<SharedLink> links, boolean hasMore, Long nextSeq, Long total, List<SharedTally.Day> days,
                    List<UUID> senders) {
    }

    /** 只对自己删除几条消息（可以是别人的、撤回了的、系统消息）：最多 100 条，要在同一个会话里 */
    record HideRequest(@NotEmpty @Size(max = 100) List<@NotNull UUID> messageIds) {
    }

    /** messages.hidden 事件：自己（在别的设备上）删掉了这几条 */
    record MessagesHidden(List<UUID> messageIds) {
    }

    /** 清空聊天记录：upToSeq 是客户端已经同步到的位置（之后刚到的新消息不清） */
    record ClearRequest(@NotNull @PositiveOrZero Long upToSeq) {
    }

    /** 一条消息的一版正文。writtenAt：这一版写下的时间（原文是发送时间，之后是那次编辑的时间） */
    record EditVersion(String body, Instant writtenAt) {
    }

    /**
     * 编辑记录：versions 第一个是现在的内容，往后越来越早。
     * complete：最早一版就是原文（这个功能之前的编辑没存旧内容，那时为 false）。
     */
    record EditHistory(UUID messageId, List<EditVersion> versions, boolean complete) {
    }

    /** 清空的结果，也是 conversation.cleared 事件的内容 */
    record Cleared(long clearedSeq) {
    }

    record ReadUpdated(long lastReadSeq) {
    }

    /** 推给其他成员的「某人读到了哪」（read.receipt）。 */
    record ReadReceipt(UUID userId, long lastReadSeq) {
    }

    /** 「正在输入」的上报：typing 不给当作 true（开始 / 还在打字），false 是停了（发出去了、清空了） */
    record TypingRequest(Boolean typing) {
    }

    /** 推送 typing 的 data：谁、在不在打字 */
    record Typing(UUID userId, boolean typing) {
    }

    /**
     * 其他人读到哪：所有在职的现任成员（「已读 n/m」的 m 算上每个人）。
     */
    record ReadsResponse(List<ReadEntry> reads) {
    }

    record ReadEntry(UUID userId, long lastReadSeq) {
    }

    /** 一条消息谁读了、几点读的（只有读了的人） */
    record MessageReads(List<MessageRead> reads) {
    }

    /** readAt 为空：记时间的功能上线前读的，不知道几点 */
    record MessageRead(UUID userId, Instant readAt) {
    }

    record MembersChanged(List<UUID> memberIds) {
    }
}
