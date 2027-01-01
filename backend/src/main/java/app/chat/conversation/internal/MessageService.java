package app.chat.conversation.internal;

import app.chat.conversation.AttachmentChanges;
import app.chat.conversation.FileNotices;
import app.chat.conversation.MeetingCards;
import app.chat.conversation.MessageAttachments;
import app.chat.conversation.MessageEvents;
import app.chat.conversation.MessageEvents.MessageEdited;
import app.chat.conversation.MessageEvents.MessagePosted;
import app.chat.conversation.internal.ConversationDtos.ChannelChanged;
import app.chat.conversation.internal.ConversationDtos.ChannelSettings;
import app.chat.conversation.internal.ConversationDtos.Conversation;
import app.chat.conversation.internal.ConversationDtos.FileQuote;
import app.chat.conversation.internal.ConversationDtos.FileQuoteRequest;
import app.chat.conversation.internal.ConversationDtos.WorkCard;
import app.chat.conversation.internal.ConversationDtos.ForwardedFrom;
import app.chat.conversation.internal.ConversationDtos.Message;
import app.chat.conversation.internal.ConversationDtos.MessagePage;
import app.chat.conversation.internal.ConversationDtos.PinsChanged;
import app.chat.conversation.internal.ConversationDtos.ReadUpdated;
import app.chat.conversation.internal.ConversationDtos.Renamed;
import app.chat.conversation.internal.ConversationDtos.ReplyPreview;
import app.chat.conversation.internal.ConversationDtos.SystemEvent;
import app.chat.conversation.internal.ConversationRepository.ConversationRow;
import app.chat.conversation.internal.MessageRepository.MessageRow;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.tally.SharedTally;
import app.chat.shared.web.ApiException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 发消息（可以引用一条消息作为回复、带附件）、编辑、撤回、表情回应、读消息。不把消息内容写进日志（ADR-0011）。
 *
 * <p>所有改动都从会话的同一个计数器取号（ADR-0004）：新消息的号是它的 seq，编辑、撤回、表情的号写进
 * 消息的 updated_seq。断线补拉按 updated_seq 拉，离线期间的改动一条不少（docs/events.md）。
 */
@Service
@EnableConfigurationProperties(MessageProperties.class)
class MessageService implements MeetingCards, FileNotices, AttachmentChanges {

    record SendResult(Message message, boolean created) {
    }

    static final int DEFAULT_LIMIT = 50;
    static final int MAX_LIMIT = 200;
    private final ConversationService conversations;
    private final ConversationRepository conversationRows;
    private final MessageRepository messages;
    private final EventPusher pusher;
    private final MessageAttachments attachments;
    private final StickerService stickers;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;
    private final MessageProperties limits;
    private final LinkPreviewService previews;
    private final LinkPreviewRepository previewRows;

    MessageService(ConversationService conversations, ConversationRepository conversationRows,
                   MessageRepository messages, EventPusher pusher, MessageAttachments attachments,
                   StickerService stickers, ApplicationEventPublisher events, TransactionTemplate tx,
                   MessageProperties limits, LinkPreviewService previews, LinkPreviewRepository previewRows) {
        this.previews = previews;
        this.previewRows = previewRows;
        this.conversations = conversations;
        this.conversationRows = conversationRows;
        this.messages = messages;
        this.pusher = pusher;
        this.attachments = attachments;
        this.stickers = stickers;
        this.events = events;
        this.tx = tx;
        this.limits = limits;
    }

    /**
     * 发消息或回复。同一个 clientMsgId 重发时返回已有的那条（ADR-0005）。两个请求同时到达时，后插入的那个
     * 撞上唯一约束，整个事务回滚（拿到的 seq 也一起回滚，不会留下空号），再读出先插入的那条。
     */
    SendResult send(UUID conversationId, UUID senderId, UUID clientMsgId, String body, UUID replyToId,
                    Collection<UUID> mentionIds, boolean mentionsAll, List<UUID> attachmentIds) {
        return send(conversationId, senderId, clientMsgId, body, replyToId, mentionIds, mentionsAll, attachmentIds, null);
    }

    /**
     * 带 stickerId 就是发贴纸：正文要为空、不能带附件（400 validation_failed），贴纸不在了 400 invalid_sticker。
     * 贴纸按发出时的样子存进消息，以后贴纸被删也照样显示。
     */
    SendResult send(UUID conversationId, UUID senderId, UUID clientMsgId, String body, UUID replyToId,
                    Collection<UUID> mentionIds, boolean mentionsAll, List<UUID> attachmentIds, UUID stickerId) {
        return send(conversationId, senderId, clientMsgId, body, replyToId, mentionIds, mentionsAll, attachmentIds,
            stickerId, true, null, null, false);
    }

    /**
     * linkPreview：正文里有网址时带不带卡片（{@link LinkPreviewService#choose} 定用哪个网址）。
     * 网址还没抓过的先发出去，抓到了再推 message.updated 补上卡片。
     * fileQuote：引用这个会话里某个文件的一页或一格（ADR-0038），和回复一样要写点字或带附件，不能和贴纸一起。
     * workCard：跟着问题一起发的工作卡片（ADR-0044），规矩一样。
     * keepOriginals：附件的原片一直留着（「原图」，ADR-0045）。
     */
    SendResult send(UUID conversationId, UUID senderId, UUID clientMsgId, String body, UUID replyToId,
                    Collection<UUID> mentionIds, boolean mentionsAll, List<UUID> attachmentIds, UUID stickerId,
                    boolean linkPreview, FileQuoteRequest fileQuote, WorkCard workCard, boolean keepOriginals) {
        var files = attachmentIds.stream().distinct().toList();
        if (stickerId != null && (!body.isBlank() || !files.isEmpty() || fileQuote != null || workCard != null)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed",
                "A sticker is sent on its own, without text, attachments or a file quote");
        }
        if (stickerId == null && body.isBlank() && files.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "A message needs text or an attachment");
        }
        var existing = messages.findByClientId(senderId, clientMsgId);
        if (existing.isPresent()) {
            return duplicate(existing.get(), conversationId, senderId);
        }
        try {
            return tx.execute(status -> {
                var conversation = conversations.requireMember(conversationId, senderId);
                conversations.requireRecipientActive(conversation, senderId);
                requireCanPost(conversation, senderId);
                UUID replyToSenderId = null;
                if (replyToId != null) {
                    var original = messages.findById(replyToId)
                        .filter(r -> r.conversationId().equals(conversationId))
                        .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "invalid_reply",
                            "You can only reply to a message in the same conversation"));
                    requireNotSystem(original);
                    if (original.deleted()) {
                        throw messageDeleted();
                    }
                    replyToSenderId = original.senderId();
                }
                // 先查好再取号：读格子里的字要开文件，不在锁着会话的时候做
                var quote = fileQuote == null ? null : attachments.quote(conversationId, fileQuote.attachmentId(),
                    fileQuote.version(), fileQuote.page(), fileQuote.sheet(), fileQuote.cell());
                var sticker = stickerId == null ? null : stickers.forMessage(stickerId, senderId);
                long seq = messages.nextSeq(conversationId);
                var row = sticker != null
                    ? messages.insert(conversation.teamId(), conversationId, seq, senderId, clientMsgId, "", replyToId,
                        false, null, null, sticker)
                    : messages.insert(conversation.teamId(), conversationId, seq, senderId, clientMsgId, body,
                        replyToId, mentionsAll && conversation.hasMentionAll());
                if (quote != null) {
                    row = messages.setFileQuote(row.id(), quote);
                }
                if (workCard != null) {
                    row = messages.setWorkCard(row.id(), workCard);
                }
                if (!files.isEmpty()) {
                    attachments.attach(row.id(), conversationId, senderId, files, keepOriginals);
                }
                String previewUrl = null;
                if (sticker == null) {
                    saveMentions(row, conversation, senderId, mentionIds);
                    previewUrl = linkPreview ? previews.choose(body) : null;
                    if (!linkPreview || previewUrl != null) {
                        previewRows.setForMessage(row.id(), linkPreview, previewUrl);
                    }
                }
                var message = announcePosted(conversation, row, files.size(), replyToSenderId);
                if (previewUrl != null && message.linkPreview() == null) {
                    previews.fetchLater(previewUrl);
                }
                return new SendResult(message, true);
            });
        } catch (DuplicateKeyException e) {
            var row = messages.findByClientId(senderId, clientMsgId).orElseThrow(() -> e);
            return duplicate(row, conversationId, senderId);
        }
    }

    /**
     * 新消息已经写好（附件、提及也挂上了）之后：发送人本来读完了的话跟着读到这条（自己发的不算未读）、推给会话成员、发 MessagePosted
     * 让通知模块处理。发消息和转发共用。
     */
    private Message announcePosted(ConversationRow conversation, MessageRow row, int attachmentCount,
                                   UUID replyToSenderId) {
        var senderId = row.senderId();
        conversationRows.markReadIfCaughtUp(conversation.id(), senderId, row.seq());
        var levels = conversationRows.notifyLevels(conversation.id());
        var message = view(row);
        pusher.push(levels.keySet(), RealtimeEvent.of("message.created", conversation.id(), row.seq(), message));
        levels.remove(senderId);
        var sticker = row.sticker();
        var text = sticker == null ? preview(row.body()) : sticker.emoji() == null ? "" : sticker.emoji();
        events.publishEvent(new MessagePosted(row.id(), conversation.teamId(), conversation.id(),
            conversation.type(), conversation.fullName(), row.seq(), senderId, text, attachmentCount,
            Set.copyOf(message.mentionIds()), row.mentionsAll(), levels, null, replyToSenderId, voiceMs(message),
            roundMs(message), sticker != null));
        return message;
    }

    /** 一次最多转发到几个会话 */
    static final int MAX_FORWARD_TARGETS = 10;
    /** 一个会话最多置顶几条 */
    static final int MAX_PINS = 3;

    /**
     * 转发：在每个目标会话里以转发人的名义发一条新消息（正文照抄，附件复制一份，带「转发自」）。
     * 源消息要是转发人能看的会话里的普通消息（系统消息、通话记录、撤回的不行，400 cannot_forward）；
     * 每个目标照发消息的规则查（不是成员 404 / 403，公告模式 403，对方账号停用 409），先全部查完才发，
     * 整个请求在一个事务里，任何一个出错都不会发出一半。目标按 id 排序处理，避免两个转发互相等锁。
     * 转发的转发仍指向最早的那条。结果按请求里目标的顺序返回。
     * 给了 batchId（客户端重试时不变）：每个目标的 clientMsgId 由它算出来，已经发成的返回原来那条，不再发一遍。
     * 给了 attachmentId 就只转这一个附件（看大图时转发一张图，不带正文）；不是这条消息的附件就 400 invalid_attachment。
     */
    List<Message> forward(UUID messageId, UUID userId, List<UUID> conversationIds) {
        return forward(messageId, userId, conversationIds, null, null);
    }

    List<Message> forward(UUID messageId, UUID userId, List<UUID> conversationIds, UUID attachmentId, UUID batchId) {
        try {
            return forwardOnce(messageId, userId, conversationIds, attachmentId, batchId);
        } catch (DuplicateKeyException e) {
            if (batchId == null) {
                throw e;
            }
            // 同一批的两个请求同时到：另一个先发成了，再来一遍就都找得到
            return forwardOnce(messageId, userId, conversationIds, attachmentId, batchId);
        }
    }

    /** 同一批、同一条消息（或其中一个附件）、同一个目标，每次算出来都一样 */
    private static UUID forwardClientId(UUID batchId, UUID messageId, UUID attachmentId, UUID conversationId) {
        return batchId == null ? UUID.randomUUID() : UUID.nameUUIDFromBytes(
            (batchId + "/" + messageId + "/" + attachmentId + "/" + conversationId).getBytes(StandardCharsets.UTF_8));
    }

    private List<Message> forwardOnce(UUID messageId, UUID userId, List<UUID> conversationIds, UUID attachmentId,
                                      UUID batchId) {
        var wanted = new ArrayList<>(new LinkedHashSet<>(conversationIds));
        if (wanted.isEmpty() || wanted.size() > MAX_FORWARD_TARGETS) {
            throw ApiException.invalidField("conversationIds", "length", "Pick 1 to 10 conversations");
        }
        return tx.execute(status -> {
            var source = messages.findById(messageId).orElseThrow(MessageService::notFound);
            conversations.requireMember(source.conversationId(), userId);
            if (source.systemEvent() != null || source.callInfo() != null || source.deleted()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "cannot_forward",
                    "System messages, call records and recalled messages can't be forwarded");
            }
            var origin = source.forwardedFrom() != null ? source.forwardedFrom()
                : new ForwardedFrom(source.senderId(), source.conversationId());
            var order = wanted.stream().sorted().toList();
            var targets = new LinkedHashMap<UUID, ConversationRow>();
            for (var id : order) {
                var conversation = conversations.requireMember(id, userId);
                conversations.requireRecipientActive(conversation, userId);
                requireCanPost(conversation, userId);
                targets.put(id, conversation);
            }
            var files = attachments.forMessages(List.of(messageId)).getOrDefault(messageId, List.of());
            if (attachmentId != null && files.stream().noneMatch(a -> a.id().equals(attachmentId))) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_attachment", "This file isn't part of the message");
            }
            boolean one = attachmentId != null;
            int fileCount = one ? 1 : files.size();
            var sent = new HashMap<UUID, Message>();
            for (var conversation : targets.values()) {
                var clientId = forwardClientId(batchId, messageId, attachmentId, conversation.id());
                var existing = batchId == null ? Optional.<MessageRow>empty() : messages.findByClientId(userId, clientId);
                if (existing.isPresent()) {
                    sent.put(conversation.id(), view(existing.get()));
                    continue;
                }
                long seq = messages.nextSeq(conversation.id());
                var row = messages.insert(conversation.teamId(), conversation.id(), seq, userId, clientId,
                    one ? "" : source.body(), null, false, null, origin, one ? null : source.sticker());
                if (fileCount > 0) {
                    attachments.copyToMessage(messageId, row.id(), conversation.id(), userId, attachmentId);
                }
                if (!one) {
                    previewRows.copy(messageId, row.id());
                }
                sent.put(conversation.id(), announcePosted(conversation, row, fileCount, null));
            }
            return wanted.stream().map(sent::get).toList();
        });
    }

    /**
     * 标为未读：把我读到的位置退到这条消息之前（只影响自己，对方看到的「已读」不变）。已经比这更早就不动；变了就通知我的其他设备。
     */
    void markUnread(UUID conversationId, UUID userId, UUID messageId) {
        tx.executeWithoutResult(status -> {
            conversations.requireMember(conversationId, userId);
            var row = messages.findById(messageId).filter(r -> r.conversationId().equals(conversationId))
                .orElseThrow(MessageService::notFound);
            conversationRows.moveReadBack(conversationId, userId, row.seq() - 1).ifPresent(lastRead ->
                pusher.push(List.of(userId), RealtimeEvent.of("read.updated", conversationId, null,
                    new ReadUpdated(lastRead))));
        });
    }

    /**
     * 置顶或取消置顶一条消息。任何成员都行，公告模式的频道只有负责人（和发消息同一条规则）。
     * 本来就是这个状态时什么都不做。有变化时：留一条系统消息（message_pinned / message_unpinned）、
     * 给会话成员推 conversation.pins。一个会话最多 3 条，满了再置顶 409 too_many_pins。
     */
    void setPinned(UUID messageId, UUID userId, boolean pinned) {
        tx.executeWithoutResult(status -> {
            var current = lockAndLoad(messageId, userId);
            requireNotSystem(current);
            var conversation = conversations.requireMember(current.conversationId(), userId);
            if (pinned) {
                // 对方停用后已有的置顶还要能取消，所以只在置顶时检查
                conversations.requireRecipientActive(conversation, userId);
            }
            requireCanPost(conversation, userId);
            if (pinned) {
                if (current.deleted()) {
                    throw messageDeleted();
                }
                if (!messages.addPin(current.conversationId(), messageId, userId)) {
                    return;
                }
                if (messages.pinCount(current.conversationId()) > MAX_PINS) {
                    // 抛出去整个事务回滚，刚加的这条也不会留下
                    throw new ApiException(HttpStatus.CONFLICT, "too_many_pins",
                        "At most 3 messages can be pinned; unpin one first");
                }
            } else if (!messages.removePin(messageId)) {
                return;
            }
            var members = conversationRows.memberIds(current.conversationId());
            postSystemLine(current.teamId(), current.conversationId(), userId,
                SystemEvent.pin(pinned ? "message_pinned" : "message_unpinned", messageId), members);
            pushPins(current.conversationId(), members);
        });
    }

    private void pushPins(UUID conversationId, List<UUID> members) {
        pusher.push(members, RealtimeEvent.of("conversation.pins", conversationId, null,
            new PinsChanged(conversations.pinnedMessages(conversationId))));
    }

    /**
     * 小群改名（任何成员都行）：改名字、留一条系统消息、通知所有成员，在同一个事务里。
     * 名字没变就什么都不做，不占号、不推事件。系统消息不算未读、不发 MessagePosted（所以没有通知）。
     */
    Conversation renameGroup(UUID conversationId, UUID userId, String name) {
        var wanted = name == null || name.isBlank() ? null : name.strip();
        return tx.execute(status -> {
            var found = conversations.requireMember(conversationId, userId);
            if (!"group".equals(found.type())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_group", "Only group chats can be renamed");
            }
            messages.lockConversation(conversationId);
            var current = conversations.requireMember(conversationId, userId);
            ConversationService.requireGroupEditor(current, userId);
            if (Objects.equals(current.name(), wanted)) {
                return conversations.get(conversationId, userId);
            }
            conversationRows.setName(conversationId, wanted);
            long seq = messages.nextSeq(conversationId);
            var row = messages.insert(null, conversationId, seq, userId, UUID.randomUUID(), "", null, false,
                new SystemEvent("renamed", wanted));
            var members = conversationRows.memberIds(conversationId);
            pusher.push(members, RealtimeEvent.of("conversation.renamed", conversationId, null, new Renamed(wanted)));
            pusher.push(members, RealtimeEvent.of("message.created", conversationId, seq, view(row)));
            return conversations.get(conversationId, userId);
        });
    }

    /**
     * 改频道设置（名字、说明、公告模式），只有负责人能改。每改一项留一条系统消息，按名字 → 说明 → 公告模式的顺序；
     * 值没变的项不写、不占号。有变化时最后给频道所有成员推 conversation.changed。和别的频道重名 409。
     */
    Conversation updateChannel(UUID conversationId, UUID userId, ChannelSettings settings) {
        try {
            return tx.execute(status -> {
                var found = conversations.requireMember(conversationId, userId);
                if (!found.isChannel()) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_channel",
                        "Only channels have these settings");
                }
                conversations.requireChannelManager(found, userId);
                messages.lockConversation(conversationId);
                var current = conversations.requireMember(conversationId, userId);
                // 话题只有名字、图标、关闭；频道没有关闭（话题的说明、公告模式跟着频道）。频道和话题都能有表情图标
                if (current.isTopic() && (settings.hasTopic() || settings.postPolicy() != null
                    || settings.topicPolicy() != null)) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_channel", "Topics only have a name and an icon");
                }
                if (!current.isTopic() && settings.closed() != null) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_topic", "Only topics can be closed");
                }
                var changes = new ArrayList<SystemEvent>();
                boolean quiet = false;
                if (settings.name() != null && !settings.name().equals(current.name())) {
                    conversationRows.setName(conversationId, settings.name());
                    changes.add(new SystemEvent(current.isTopic() ? "topic_renamed" : "channel_renamed", settings.name()));
                }
                if (settings.hasIcon() && !Objects.equals(settings.icon(), current.topicIcon())) {
                    // 换图标不留系统消息，左栏和顶部直接变
                    conversationRows.setTopicIcon(conversationId, settings.icon());
                    quiet = true;
                }
                if (settings.closed() != null && settings.closed() != current.closed()) {
                    conversationRows.setClosed(conversationId, settings.closed());
                    changes.add(new SystemEvent(settings.closed() ? "topic_closed" : "topic_reopened", null));
                }
                if (settings.topicPolicy() != null && !settings.topicPolicy().equals(current.topicPolicy())) {
                    conversationRows.setTopicPolicy(conversationId, settings.topicPolicy());
                    quiet = true;
                }
                if (settings.hasTopic() && !Objects.equals(settings.topic(), current.topic())) {
                    conversationRows.setTopic(conversationId, settings.topic());
                    changes.add(new SystemEvent("topic_changed", null));
                }
                if (settings.postPolicy() != null && !settings.postPolicy().equals(current.postPolicy())) {
                    conversationRows.setPostPolicy(conversationId, settings.postPolicy());
                    changes.add(new SystemEvent("post_policy_changed", null, settings.postPolicy()));
                }
                if (changes.isEmpty() && !quiet) {
                    return conversations.get(conversationId, userId);
                }
                var members = conversationRows.memberIds(conversationId);
                for (var change : changes) {
                    postSystemLine(current.teamId(), conversationId, userId, change, members);
                }
                var result = conversations.get(conversationId, userId);
                pusher.push(members, RealtimeEvent.of("conversation.changed", conversationId, null,
                    ChannelChanged.of(result)));
                if (!current.isTopic() && !Objects.equals(result.name(), current.name())) {
                    // 只在工作组里、不在频道里的人：左栏写着频道的名字，要跟着变。只告诉他们名字，别的设置不给
                    var outside = conversationRows.onlyInWorkgroups(conversationId);
                    if (!outside.isEmpty()) {
                        pusher.push(outside, RealtimeEvent.of("conversation.changed", conversationId, null,
                            ChannelChanged.nameOnly(result.name())));
                    }
                }
                return result;
            });
        } catch (DuplicateKeyException e) {
            if (conversationRows.find(conversationId, userId).map(r -> r.isTopic()).orElse(false)) {
                throw ConversationService.topicNameTaken();
            }
            throw new ApiException(HttpStatus.CONFLICT, "channel_name_taken", "A channel with this name exists");
        }
    }

    /** 留一条系统消息并推给 members：取号、写库、推 message.created。要在已经锁了会话的事务里调。 */
    private void postSystemLine(UUID teamId, UUID conversationId, UUID senderId, SystemEvent event,
                                Collection<UUID> members) {
        long seq = messages.nextSeq(conversationId);
        var row = messages.insert(teamId, conversationId, seq, senderId, UUID.randomUUID(), "", null, false, event);
        pusher.push(members, RealtimeEvent.of("message.created", conversationId, seq, view(row)));
    }

    /**
     * 有人加入或离开团队，在团队的默认频道留一条系统消息（type 是 member_joined 或 member_left，发送人是那个成员本人）。
     * 在团队模块的事务里调用：加入时人已经在默认频道里，离开时已经移出，所以推给的是现在频道里的人。
     * 没有默认频道（比如团队刚建）就什么都不做。
     */
    void postMemberLine(UUID teamId, UUID memberId, String type) {
        conversationRows.defaultChannel(teamId).ifPresent(channelId -> tx.executeWithoutResult(status -> {
            messages.lockConversation(channelId);
            postSystemLine(teamId, channelId, memberId, SystemEvent.member(type, memberId),
                conversationRows.memberIds(channelId));
        }));
    }

    /** 会议卡片：日历建了关联这个会话的事件（在日历的事务里同步执行）。频道的消息要带团队 id */
    @Override
    public void post(UUID conversationId, UUID organizerId, MeetingCards.Meeting meeting) {
        tx.executeWithoutResult(status -> {
            messages.lockConversation(conversationId);
            var members = conversationRows.memberIds(conversationId);
            if (!members.isEmpty()) {
                postSystemLine(conversationRows.teamOf(conversationId).orElse(null), conversationId, organizerId,
                    SystemEvent.meeting(meeting), members);
            }
        });
    }

    @Override
    public boolean change(UUID messageId, java.util.function.BooleanSupplier work) {
        return Boolean.TRUE.equals(tx.execute(status -> {
            var conversationId = messages.findById(messageId).map(MessageRow::conversationId).orElse(null);
            if (conversationId == null) {
                return false;
            }
            messages.lockConversation(conversationId);
            // 等锁的时候可能撤回了
            if (messages.findById(messageId).filter(m -> !m.deleted()).isEmpty() || !work.getAsBoolean()) {
                return false;
            }
            long seq = messages.nextChangeSeq(conversationId);
            messages.setUpdatedSeq(messageId, seq);
            pushUpdated(conversationRows.memberIds(conversationId), messageId, seq);
            return true;
        }));
    }

    /** 文件更新提醒（ADR-0029）：在文件模块传文件的事务里同步执行。能合进前一条的就改那一条 */
    @Override
    public void post(UUID channelId, UUID actorId, FileNotices.FileUpdate update) {
        tx.executeWithoutResult(status -> {
            messages.lockConversation(channelId);
            var members = conversationRows.memberIds(channelId);
            if (members.isEmpty()) {
                return;
            }
            var now = Instant.now();
            MessageRow merge = null;
            ConversationDtos.FileNotice merged = null;
            if (update.added()) {
                // 接着传了好几个新文件：最新一条就是他刚留的新文件提醒（10 分钟内），合成「传了 N 个文件」
                var last = messages.latest(channelId).orElse(null);
                var file = last == null || last.systemEvent() == null ? null : last.systemEvent().file();
                if (file != null && file.added() && actorId.equals(last.senderId())
                    && last.createdAt().isAfter(now.minus(Duration.ofMinutes(10)))) {
                    merge = last;
                    merged = new ConversationDtos.FileNotice(file.itemId(), file.name(), file.mimeType(), file.version(),
                        file.note(), true, file.changes(), file.files() + 1);
                }
            } else {
                // 一小时内又给同一个文件传了新版本：改原来那条，记改了几次
                var last = messages.latestFileNotice(channelId, actorId, update.itemId(), now.minus(Duration.ofHours(1)))
                    .orElse(null);
                var file = last == null ? null : last.systemEvent().file();
                if (file != null && file.files() == 1) {
                    merge = last;
                    merged = new ConversationDtos.FileNotice(file.itemId(), update.name(), update.mimeType(),
                        update.version(), update.note(), false, file.added() ? file.changes() : file.changes() + 1, 1);
                }
            }
            if (merge != null) {
                long seq = messages.nextChangeSeq(channelId);
                messages.updateSystemEvent(merge.id(), SystemEvent.file(merged), seq);
                pushUpdated(members, merge.id(), seq);
                return;
            }
            var notice = new ConversationDtos.FileNotice(update.itemId(), update.name(), update.mimeType(),
                update.version(), update.note(), update.added(), 1, 1);
            postSystemLine(conversationRows.teamOf(channelId).orElse(null), channelId, actorId, SystemEvent.file(notice),
                members);
        });
    }

    /**
     * 小群里有人拉人进来、有人退出：留一条系统消息，推给现在群里的人（拉进来的人已经在里面，退出的人已经不在）。
     * 在 ConversationService 的事务里同步执行，失败就一起回滚。群里没人了就不写。
     */
    @EventListener
    void on(ConversationService.GroupLine line) {
        tx.executeWithoutResult(status -> {
            messages.lockConversation(line.conversationId());
            var members = conversationRows.memberIds(line.conversationId());
            if (!members.isEmpty()) {
                postSystemLine(null, line.conversationId(), line.senderId(), line.event(), members);
            }
        });
    }

    /** 编辑自己的消息，改了会提醒会话里的其他人（MessageEdited）。内容和提及都没变时什么都不做，不占号。发出超过 chat.messages.edit-window（默认 24 小时）409 edit_expired。 */
    Message edit(UUID messageId, UUID userId, String body, Collection<UUID> mentionIds, boolean mentionsAll) {
        return tx.execute(status -> {
            var current = lockAndLoad(messageId, userId);
            requireNotSystem(current);
            requireAuthor(current, userId);
            if (current.deleted()) {
                throw messageDeleted();
            }
            if (current.sticker() != null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "sticker_readonly", "A sticker can't be edited");
            }
            if (passed(MessageProperties.deadline(current.createdAt(), limits.editWindow()))) {
                throw new ApiException(HttpStatus.CONFLICT, "edit_expired", "This message is too old to edit");
            }
            var conversation = conversations.requireMember(current.conversationId(), userId);
            conversations.requireRecipientActive(conversation, userId);
            boolean all = mentionsAll && conversation.hasMentionAll();
            var wanted = mentionTargets(conversation, userId, mentionIds);
            var had = new HashSet<>(messages.mentionIds(List.of(messageId)).getOrDefault(messageId, List.of()));
            if (current.body().equals(body) && current.mentionsAll() == all && had.equals(wanted)) {
                return view(current);
            }
            long seq = messages.nextChangeSeq(current.conversationId());
            if (!current.body().equals(body)) {
                // 编辑记录：存下改之前的一版（只改了提及时正文没变，不存）
                var writtenAt = current.editedAt() != null ? current.editedAt() : current.createdAt();
                messages.saveVersion(messageId, current.body(), writtenAt);
            }
            messages.updateBody(messageId, body, all, seq);
            messages.replaceMentions(messageId, current.teamId(), current.conversationId(), wanted);
            // 卡片：原来的网址还在就留着；换了网址就换一张；发的时候点了 × 的一直不要
            String previewUrl = null;
            if (!current.body().equals(body) && previewRows.wanted(messageId)) {
                var oldUrl = previewRows.urlOf(messageId);
                previewUrl = oldUrl != null && Links.find(body).contains(oldUrl) ? oldUrl : previews.choose(body);
                if (!Objects.equals(oldUrl, previewUrl)) {
                    previewRows.setForMessage(messageId, true, previewUrl);
                }
            }
            var members = conversationRows.memberIds(current.conversationId());
            var updated = pushUpdated(members, messageId, seq);
            if (previewUrl != null && updated.linkPreview() == null) {
                previews.fetchLater(previewUrl);
            }
            if (messages.isPinned(messageId)) {
                // 置顶横幅里的摘录是正文的开头，改了要让所有人刷新
                pushPins(current.conversationId(), members);
            }
            var levels = conversationRows.notifyLevels(conversation.id());
            levels.remove(userId);
            events.publishEvent(new MessageEdited(new MessagePosted(messageId, conversation.teamId(), conversation.id(),
                conversation.type(), conversation.fullName(), current.seq(), userId, preview(body),
                updated.attachments().size(), Set.copyOf(wanted), all, levels, null, null, voiceMs(updated),
                roundMs(updated), false)));
            return updated;
        });
    }

    /**
     * 一条消息的编辑记录，会话成员都能看。不是成员 404；自己删掉或清空掉的消息也 404（看不到这条消息）；
     * 撤回的 409 message_deleted（旧版本撤回时已经删了）。没编辑过的只有现在这一版。
     */
    ConversationDtos.EditHistory history(UUID messageId, UUID userId) {
        var row = messages.findById(messageId).orElseThrow(MessageService::notFound);
        var conversation = conversations.requireMember(row.conversationId(), userId);
        if (!messages.visibleTo(messageId, userId, conversation.clearedSeq())) {
            throw notFound();
        }
        if (row.deleted()) {
            throw messageDeleted();
        }
        var older = messages.versions(messageId);
        var versions = new ArrayList<ConversationDtos.EditVersion>();
        versions.add(new ConversationDtos.EditVersion(row.body(),
            row.editedAt() != null ? row.editedAt() : row.createdAt()));
        versions.addAll(older);
        boolean complete = row.editedAt() == null
            || (!older.isEmpty() && older.getLast().writtenAt().equals(row.createdAt()));
        return new ConversationDtos.EditHistory(messageId, versions, complete);
    }

    /** 一条消息谁读了、几点读的：除我以外、在职的现任成员。会话成员都能看；不是成员、自己删掉或清空掉的消息 404 */
    ConversationDtos.MessageReads reads(UUID messageId, UUID userId) {
        var row = messages.findById(messageId).orElseThrow(MessageService::notFound);
        var conversation = conversations.requireMember(row.conversationId(), userId);
        if (!messages.visibleTo(messageId, userId, conversation.clearedSeq())) {
            throw notFound();
        }
        return conversations.messageReads(row.conversationId(), row.seq(), userId);
    }

    /**
     * 撤回自己的消息：正文、表情、提及都清掉，行留着。引用它的回复以后只显示「已撤回」。
     * 发出超过 chat.messages.recall-window（默认 24 小时）不能撤回，409 recall_expired；已经撤回的再撤回照常成功。
     */
    Message recall(UUID messageId, UUID userId) {
        return tx.execute(status -> {
            var current = lockAndLoad(messageId, userId);
            requireNotSystem(current);
            requireAuthor(current, userId);
            if (current.deleted()) {
                return view(current);
            }
            if (passed(MessageProperties.deadline(current.createdAt(), limits.recallWindow()))) {
                throw new ApiException(HttpStatus.CONFLICT, "recall_expired", "This message is too old to recall");
            }
            long seq = messages.nextChangeSeq(current.conversationId());
            messages.markDeleted(messageId, seq);
            attachments.removeForMessage(messageId);
            // 撤回的消息自动取消置顶：不写系统消息，只通知横幅变了
            boolean wasPinned = messages.removePin(messageId);
            var members = conversationRows.memberIds(current.conversationId());
            var message = pushUpdated(members, messageId, seq);
            if (wasPinned) {
                pushPins(current.conversationId(), members);
            }
            return message;
        });
    }

    /**
     * 加或取消一个表情。每人在一条消息上只留一个表情（和 Teams 一样）：加新的会换掉自己原来的。
     * 已经是这个状态时什么都不做，不占号。
     */
    Message react(UUID messageId, UUID userId, String emoji, boolean add) {
        if (!ReactionEmoji.isValid(emoji)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_emoji", "A reaction must be a single emoji");
        }
        return tx.execute(status -> {
            var current = lockAndLoad(messageId, userId);
            requireNotSystem(current);
            if (current.deleted()) {
                throw messageDeleted();
            }
            if (add) {
                var conversation = conversations.requireMember(current.conversationId(), userId);
                conversations.requireRecipientActive(conversation, userId);
            }
            boolean added = add && messages.addReaction(messageId, current.teamId(), userId, emoji);
            boolean changed = add
                ? messages.removeOtherReactions(messageId, userId, emoji) | added
                : messages.removeReaction(messageId, userId, emoji);
            if (!changed) {
                return view(current);
            }
            long seq = messages.nextChangeSeq(current.conversationId());
            messages.setUpdatedSeq(messageId, seq);
            if (added) {
                events.publishEvent(new MessageEvents.ReactionAdded(messageId, current.conversationId(),
                    current.teamId(), current.seq(), current.senderId(), userId, emoji));
            } else if (!add) {
                events.publishEvent(new MessageEvents.ReactionRemoved(messageId, current.senderId(), userId, emoji));
            }
            return pushUpdated(conversationRows.memberIds(current.conversationId()), messageId, seq);
        });
    }

    MessagePage list(UUID conversationId, UUID userId, Long before, Long after, Integer limit) {
        // 自己清空过、删掉过的消息不返回（只对自己删除，V39）
        long cleared = conversations.requireMember(conversationId, userId).clearedSeq();
        if (before != null && after != null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "Use before or after, not both");
        }
        int size = limit == null ? DEFAULT_LIMIT : Math.clamp(limit, 1, MAX_LIMIT);
        // 先读计数器再查消息：读到的号之前的改动都已经提交（取号时锁着会话，提交了别人才能取下一个号）
        long upTo = messages.lastSeq(conversationId);
        if (after != null) {
            var rows = messages.changedAfter(conversationId, userId, cleared, after, upTo, size + 1);
            boolean hasMore = rows.size() > size;
            var page = rows.subList(0, Math.min(size, rows.size()));
            long syncSeq = hasMore ? page.getLast().updatedSeq() : Math.max(upTo, after);
            // 删除不占号：别的设备在 after 之后删掉的几条一起告诉它（可能有重复，客户端拿掉就是）
            return new MessagePage(views(page), hasMore, syncSeq, messages.hiddenSince(conversationId, userId, after),
                cleared);
        }
        var rows = new ArrayList<>(before != null
            ? messages.before(conversationId, userId, cleared, before, size + 1)
            : messages.latest(conversationId, userId, cleared, size + 1));
        boolean hasMore = rows.size() > size;
        var page = new ArrayList<>(rows.subList(0, Math.min(size, rows.size())));
        Collections.reverse(page);
        return new MessagePage(views(page), hasMore, before == null ? upTo : null, null, cleared);
    }

    static final int LINKS_DEFAULT = 30;
    static final int LINKS_MAX = 100;

    /**
     * 会话里发过的网址（「链接」分页）。按消息翻页：limit 是消息条数，一条消息里的几个网址总在同一页；还有下一页时 nextSeq 是看到哪条了。
     * 不含撤回的、自己删掉的、清空聊天记录之前的。不是成员和读消息一样处理
     */
    ConversationDtos.LinkPage links(UUID conversationId, UUID userId, MessageRepository.LinkQuery query, Integer limit,
                                    ZoneId zone) {
        long cleared = conversations.requireMember(conversationId, userId).clearedSeq();
        int size = limit == null ? LINKS_DEFAULT : Math.clamp(limit, 1, LINKS_MAX);
        var rows = messages.withLinks(conversationId, userId, cleared, query, size + 1);
        var page = rows.subList(0, Math.min(size, rows.size()));
        var titles = previewRows.titles(page.stream().flatMap(r -> Links.find(r.body()).stream()).distinct().toList());
        var links = new ArrayList<ConversationDtos.SharedLink>();
        for (var row : page) {
            var text = InlineImages.plain(row.body()).strip().replaceAll("\\s+", " ");
            if (text.codePointCount(0, text.length()) > ConversationService.EXCERPT_MAX) {
                text = text.substring(0, text.offsetByCodePoints(0, ConversationService.EXCERPT_MAX)) + "…";
            }
            for (var url : Links.find(row.body())) {
                links.add(new ConversationDtos.SharedLink(url, row.id(), row.seq(), row.senderId(), row.createdAt(), text,
                    titles.get(url)));
            }
        }
        boolean hasMore = rows.size() > size;
        Long nextSeq = hasMore ? (Long) rows.get(size - 1).seq() : null;
        if (query.cursor() != null || zone == null) {
            return new ConversationDtos.LinkPage(links, hasMore, nextSeq, null, null, null);
        }
        var tally = new SharedTally(zone, query.sender());
        for (var m : messages.linkBodies(conversationId, userId, cleared)) {
            int count = Links.find(m.body()).size();
            if (count > 0) {
                tally.add(m.senderId(), m.createdAt(), count);
            }
        }
        return new ConversationDtos.LinkPage(links, hasMore, nextSeq, tally.total(), tally.days(), tally.senders());
    }

    // ---- 内部 ----

    /** 先确认能看这个会话，再锁会话，然后读消息的最新状态。 */
    private MessageRow lockAndLoad(UUID messageId, UUID userId) {
        var row = messages.findById(messageId).orElseThrow(MessageService::notFound);
        conversations.requireMember(row.conversationId(), userId);
        messages.lockConversation(row.conversationId());
        var current = messages.findById(messageId).orElseThrow(MessageService::notFound);
        if (current.callInfo() != null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "call_record_readonly", "A call record can't be changed");
        }
        return current;
    }

    private Message pushUpdated(List<UUID> recipients, UUID messageId, long seq) {
        var row = messages.findById(messageId).orElseThrow();
        var message = view(row);
        pusher.push(recipients, RealtimeEvent.of("message.updated", row.conversationId(), seq, message));
        return message;
    }

    private void saveMentions(MessageRow row, ConversationRow conversation, UUID senderId, Collection<UUID> ids) {
        var targets = mentionTargets(conversation, senderId, ids);
        if (!targets.isEmpty()) {
            messages.replaceMentions(row.id(), row.teamId(), row.conversationId(), targets);
        }
    }

    /** 只有会话里的人才能被 @；@ 自己不算。 */
    private Set<UUID> mentionTargets(ConversationRow conversation, UUID senderId, Collection<UUID> ids) {
        if (ids == null || ids.isEmpty()) {
            return Set.of();
        }
        var members = new HashSet<>(conversationRows.memberIds(conversation.id()));
        var result = new LinkedHashSet<UUID>();
        for (var id : ids) {
            if (id != null && members.contains(id) && !id.equals(senderId)) {
                result.add(id);
            }
        }
        return result;
    }

    Message view(MessageRow row) {
        return views(List.of(row)).getFirst();
    }

    private List<Message> views(List<MessageRow> rows) {
        var ids = rows.stream().map(MessageRow::id).toList();
        var mentions = messages.mentionIds(ids);
        var reactions = messages.reactions(ids);
        var originals = messages.findByIds(rows.stream().map(MessageRow::replyToId).filter(Objects::nonNull)
            .collect(Collectors.toSet()));
        // 被回复的消息的附件也一起查：引用里显示第一张图片的小图
        var files = attachments.forMessages(Stream.concat(ids.stream(), originals.keySet().stream())
            .collect(Collectors.toSet()));
        var cards = previewRows.forMessages(ids);
        var quoted = attachments.quoted(rows.stream().map(MessageRow::fileQuote).filter(Objects::nonNull)
            .map(MessageAttachments.FileQuote::attachmentId).collect(Collectors.toSet()));
        return rows.stream().map(r -> {
            var original = r.replyToId() == null ? null : originals.get(r.replyToId());
            return Message.of(r, original == null ? null : ReplyPreview.of(original, files.get(original.id())),
                mentions.get(r.id()),
                reactions.get(r.id()), files.get(r.id()), deadlines(r), cards.get(r.id()),
                FileQuote.of(r.fileQuote(), r.fileQuote() == null ? null : quoted.get(r.fileQuote().attachmentId())));
        }).toList();
    }

    /**
     * 后台抓到了一个网址的预览：最近 {@link LinkPreviewService#LATE_WINDOW} 内带这个网址的消息补上卡片，
     * 占一个号（updated_seq），推 message.updated，断线的设备补拉时也能拿到。
     */
    @EventListener
    void on(LinkPreviewService.Ready ready) {
        var since = Instant.now().minus(LinkPreviewService.LATE_WINDOW);
        for (var ref : previewRows.recentWith(ready.url(), since)) {
            tx.executeWithoutResult(status -> {
                messages.lockConversation(ref.conversationId());
                long seq = messages.nextChangeSeq(ref.conversationId());
                messages.setUpdatedSeq(ref.id(), seq);
                pushUpdated(conversationRows.memberIds(ref.conversationId()), ref.id(), seq);
            });
        }
    }

    /** 消息里有语音就是它的时长（通知里写「语音 0:12」），没有是 null */
    private static Integer voiceMs(Message message) {
        return message.attachments().stream().filter(MessageAttachments.Attachment::voice)
            .map(MessageAttachments.Attachment::durationMs).findFirst().orElse(null);
    }

    /** 消息里有圆形视频就是它的时长（通知里写「视频消息 0:12」），没有是 null */
    private static Integer roundMs(Message message) {
        return message.attachments().stream().filter(MessageAttachments.Attachment::round)
            .map(a -> a.videoMs() == null ? 0 : a.videoMs()).findFirst().orElse(null);
    }

    /** 通知里显示的正文开头。通知内容经推送服务转发时是加密的，只有收件人的浏览器能解开 */
    private static String preview(String body) {
        var text = InlineImages.plain(body).strip().replaceAll("\\s+", " ");
        return text.length() > 140 ? text.substring(0, 140) + "…" : text;
    }

    private SendResult duplicate(MessageRow row, UUID conversationId, UUID senderId) {
        if (!row.conversationId().equals(conversationId)) {
            throw new ApiException(HttpStatus.CONFLICT, "client_msg_id_reused",
                "This clientMsgId was used in another conversation");
        }
        conversations.requireMember(conversationId, senderId);
        return new SendResult(view(row), false);
    }

    /** 系统消息（小群改名、频道设置变化）不能回复、编辑、撤回、加表情 */
    private static void requireNotSystem(MessageRow row) {
        if (row.systemEvent() != null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "system_message", "System messages can't be changed or replied to");
        }
    }

    /** 公告模式（post_policy = leaders）的频道里只有负责人能发消息（回复也算），别人 403；表情不受影响。 */
    private void requireCanPost(ConversationRow conversation, UUID senderId) {
        if (!conversations.canPost(conversation, senderId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "announcement_only", "Only team leaders can post here");
        }
    }

    private static void requireAuthor(MessageRow row, UUID userId) {
        if (!Objects.equals(row.senderId(), userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not_author", "Only the sender can change this message");
        }
    }

    /** 编辑、撤回的截止时间。系统消息、通话记录、已撤回的消息不能改，都是 null；贴纸不能编辑；不限时也是 null */
    private Message.Deadlines deadlines(MessageRow row) {
        if (row.systemEvent() != null || row.callInfo() != null || row.deleted()) {
            return Message.Deadlines.NONE;
        }
        var edit = row.sticker() == null ? MessageProperties.deadline(row.createdAt(), limits.editWindow()) : null;
        return new Message.Deadlines(edit, MessageProperties.deadline(row.createdAt(), limits.recallWindow()));
    }

    /** 按服务器时间判断是否已经过了截止时间 */
    private static boolean passed(Instant deadline) {
        return deadline != null && Instant.now().isAfter(deadline);
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "message_not_found", "Message not found");
    }

    private static ApiException messageDeleted() {
        return new ApiException(HttpStatus.CONFLICT, "message_deleted", "This message was recalled");
    }
}
