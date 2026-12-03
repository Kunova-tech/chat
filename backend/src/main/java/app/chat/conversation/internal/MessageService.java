package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.Message;
import app.chat.conversation.internal.ConversationDtos.MessagePage;
import app.chat.conversation.internal.ConversationRepository.ConversationRow;
import app.chat.conversation.internal.MessageRepository.MessageRow;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.web.ApiException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 发消息、回复、编辑、撤回、表情回应、读消息。不把消息内容写进日志（ADR-0011）。
 *
 * <p>所有改动都从会话的同一个计数器取号（ADR-0004）：新消息的号是它的 seq，编辑、撤回、表情、新回复的号写进
 * 消息的 updated_seq。断线补拉按 updated_seq 拉，离线期间的改动一条不少（docs/events.md）。
 */
@Service
class MessageService {

    record SendResult(Message message, boolean created) {
    }

    static final int DEFAULT_LIMIT = 50;
    static final int MAX_LIMIT = 200;
    static final int MAX_REPLIES = 500;
    /** 表情回应只能用这几个，前端的选择器也只有这几个 */
    static final Set<String> EMOJI = Set.of("👍", "❤️", "😂", "😮", "😢", "🙏", "🎉", "👀");

    private final ConversationService conversations;
    private final ConversationRepository conversationRows;
    private final MessageRepository messages;
    private final EventPusher pusher;
    private final TransactionTemplate tx;

    MessageService(ConversationService conversations, ConversationRepository conversationRows,
                   MessageRepository messages, EventPusher pusher, TransactionTemplate tx) {
        this.conversations = conversations;
        this.conversationRows = conversationRows;
        this.messages = messages;
        this.pusher = pusher;
        this.tx = tx;
    }

    /**
     * 发消息或回复。同一个 clientMsgId 重发时返回已有的那条（ADR-0005）。两个请求同时到达时，后插入的那个
     * 撞上唯一约束，整个事务回滚（拿到的 seq 也一起回滚，不会留下空号），再读出先插入的那条。
     */
    SendResult send(UUID conversationId, UUID senderId, UUID clientMsgId, String body, UUID threadRootId,
                    Collection<UUID> mentionIds, boolean mentionsAll) {
        var existing = messages.findByClientId(senderId, clientMsgId);
        if (existing.isPresent()) {
            return duplicate(existing.get(), conversationId, senderId);
        }
        try {
            return tx.execute(status -> {
                var conversation = conversations.requireMember(conversationId, senderId);
                MessageRow root = null;
                if (threadRootId != null) {
                    root = messages.findById(threadRootId)
                        .filter(r -> r.conversationId().equals(conversationId) && r.threadRootId() == null)
                        .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "invalid_thread",
                            "Replies go under a top-level message of the same conversation"));
                    if (root.deleted()) {
                        throw messageDeleted();
                    }
                }
                long seq = messages.nextSeq(conversationId);
                var row = messages.insert(conversation.teamId(), conversationId, seq, senderId, clientMsgId, body,
                    threadRootId, mentionsAll && conversation.isChannel());
                saveMentions(row, conversation, senderId, mentionIds);
                // 自己发的消息不算未读
                conversationRows.markRead(conversationId, senderId, seq);
                var recipients = conversationRows.memberIds(conversationId);
                var message = view(row);
                pusher.push(recipients, RealtimeEvent.of("message.created", conversationId, seq, message));
                if (root != null) {
                    messages.touchThreadRoot(root.id(), 1, seq);
                    pushUpdated(recipients, root.id(), seq);
                }
                return new SendResult(message, true);
            });
        } catch (DuplicateKeyException e) {
            var row = messages.findByClientId(senderId, clientMsgId).orElseThrow(() -> e);
            return duplicate(row, conversationId, senderId);
        }
    }

    /** 编辑自己的消息。内容和提及都没变时什么都不做，不占号。 */
    Message edit(UUID messageId, UUID userId, String body, Collection<UUID> mentionIds, boolean mentionsAll) {
        return tx.execute(status -> {
            var current = lockAndLoad(messageId, userId);
            requireAuthor(current, userId);
            if (current.deleted()) {
                throw messageDeleted();
            }
            var conversation = conversations.requireMember(current.conversationId(), userId);
            boolean all = mentionsAll && conversation.isChannel();
            var wanted = mentionTargets(conversation, userId, mentionIds);
            var had = new HashSet<>(messages.mentionIds(List.of(messageId)).getOrDefault(messageId, List.of()));
            if (current.body().equals(body) && current.mentionsAll() == all && had.equals(wanted)) {
                return view(current);
            }
            long seq = messages.nextChangeSeq(current.conversationId());
            messages.updateBody(messageId, body, all, seq);
            messages.replaceMentions(messageId, current.teamId(), current.conversationId(), wanted);
            return pushUpdated(conversationRows.memberIds(current.conversationId()), messageId, seq);
        });
    }

    /** 撤回自己的消息：正文、表情、提及都清掉，行留着。是回复的话，主消息的回复数减一。 */
    Message recall(UUID messageId, UUID userId) {
        return tx.execute(status -> {
            var current = lockAndLoad(messageId, userId);
            requireAuthor(current, userId);
            if (current.deleted()) {
                return view(current);
            }
            long seq = messages.nextChangeSeq(current.conversationId());
            messages.markDeleted(messageId, seq);
            var recipients = conversationRows.memberIds(current.conversationId());
            var result = pushUpdated(recipients, messageId, seq);
            if (current.threadRootId() != null) {
                messages.touchThreadRoot(current.threadRootId(), -1, seq);
                pushUpdated(recipients, current.threadRootId(), seq);
            }
            return result;
        });
    }

    /** 加或取消一个表情。已经是这个状态时什么都不做，不占号。 */
    Message react(UUID messageId, UUID userId, String emoji, boolean add) {
        if (!EMOJI.contains(emoji)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_emoji", "This reaction is not offered");
        }
        return tx.execute(status -> {
            var current = lockAndLoad(messageId, userId);
            if (current.deleted()) {
                throw messageDeleted();
            }
            boolean changed = add
                ? messages.addReaction(messageId, current.teamId(), userId, emoji)
                : messages.removeReaction(messageId, userId, emoji);
            if (!changed) {
                return view(current);
            }
            long seq = messages.nextChangeSeq(current.conversationId());
            messages.setUpdatedSeq(messageId, seq);
            return pushUpdated(conversationRows.memberIds(current.conversationId()), messageId, seq);
        });
    }

    MessagePage list(UUID conversationId, UUID userId, Long before, Long after, Integer limit) {
        conversations.requireMember(conversationId, userId);
        if (before != null && after != null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "Use before or after, not both");
        }
        int size = limit == null ? DEFAULT_LIMIT : Math.clamp(limit, 1, MAX_LIMIT);
        // 先读计数器再查消息：读到的号之前的改动都已经提交（取号时锁着会话，提交了别人才能取下一个号）
        long upTo = messages.lastSeq(conversationId);
        if (after != null) {
            var rows = messages.changedAfter(conversationId, after, upTo, size + 1);
            boolean hasMore = rows.size() > size;
            var page = rows.subList(0, Math.min(size, rows.size()));
            long syncSeq = hasMore ? page.getLast().updatedSeq() : Math.max(upTo, after);
            return new MessagePage(views(page), hasMore, syncSeq);
        }
        var rows = new ArrayList<>(before != null
            ? messages.rootsBefore(conversationId, before, size + 1)
            : messages.latestRoots(conversationId, size + 1));
        boolean hasMore = rows.size() > size;
        var page = new ArrayList<>(rows.subList(0, Math.min(size, rows.size())));
        Collections.reverse(page);
        return new MessagePage(views(page), hasMore, before == null ? upTo : null);
    }

    MessagePage replies(UUID rootId, UUID userId) {
        var root = messages.findById(rootId).orElseThrow(MessageService::notFound);
        conversations.requireMember(root.conversationId(), userId);
        var rows = messages.replies(rootId, MAX_REPLIES + 1);
        boolean hasMore = rows.size() > MAX_REPLIES;
        return new MessagePage(views(rows.subList(0, Math.min(MAX_REPLIES, rows.size()))), hasMore, null);
    }

    // ---- 内部 ----

    /** 先确认能看这个会话，再锁会话，然后读消息的最新状态。 */
    private MessageRow lockAndLoad(UUID messageId, UUID userId) {
        var row = messages.findById(messageId).orElseThrow(MessageService::notFound);
        conversations.requireMember(row.conversationId(), userId);
        messages.lockConversation(row.conversationId());
        return messages.findById(messageId).orElseThrow(MessageService::notFound);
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

    private Message view(MessageRow row) {
        return views(List.of(row)).getFirst();
    }

    private List<Message> views(List<MessageRow> rows) {
        var ids = rows.stream().map(MessageRow::id).toList();
        var mentions = messages.mentionIds(ids);
        var reactions = messages.reactions(ids);
        return rows.stream().map(r -> Message.of(r, mentions.get(r.id()), reactions.get(r.id()))).toList();
    }

    private SendResult duplicate(MessageRow row, UUID conversationId, UUID senderId) {
        if (!row.conversationId().equals(conversationId)) {
            throw new ApiException(HttpStatus.CONFLICT, "client_msg_id_reused",
                "This clientMsgId was used in another conversation");
        }
        conversations.requireMember(conversationId, senderId);
        return new SendResult(view(row), false);
    }

    private static void requireAuthor(MessageRow row, UUID userId) {
        if (!Objects.equals(row.senderId(), userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "not_author", "Only the sender can change this message");
        }
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "message_not_found", "Message not found");
    }

    private static ApiException messageDeleted() {
        return new ApiException(HttpStatus.CONFLICT, "message_deleted", "This message was recalled");
    }
}
