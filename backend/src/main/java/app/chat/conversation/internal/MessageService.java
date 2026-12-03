package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.Message;
import app.chat.conversation.internal.ConversationDtos.MessagePage;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.web.ApiException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 发消息和读消息。不记录消息内容到日志（ADR-0011）。
 */
@Service
class MessageService {

    record SendResult(Message message, boolean created) {
    }

    static final int DEFAULT_LIMIT = 50;
    static final int MAX_LIMIT = 200;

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
     * 同一个 clientMsgId 重发时返回已有的那条（ADR-0005）。两个请求同时到达时，后插入的那个
     * 撞上唯一约束，整个事务回滚（拿到的 seq 也一起回滚，不会留下空号），再读出先插入的那条。
     */
    SendResult send(UUID conversationId, UUID senderId, UUID clientMsgId, String body) {
        var existing = messages.findByClientId(senderId, clientMsgId);
        if (existing.isPresent()) {
            return duplicate(existing.get(), conversationId, senderId);
        }
        try {
            return tx.execute(status -> {
                var conversation = conversations.requireMember(conversationId, senderId);
                long seq = messages.nextSeq(conversationId);
                var row = messages.insert(conversation.teamId(), conversationId, seq, senderId, clientMsgId, body);
                // 自己发的消息不算未读
                conversationRows.markRead(conversationId, senderId, seq);
                var message = Message.of(row);
                pusher.push(conversationRows.memberIds(conversationId),
                    RealtimeEvent.of("message.created", conversationId, seq, message));
                return new SendResult(message, true);
            });
        } catch (DuplicateKeyException e) {
            var row = messages.findByClientId(senderId, clientMsgId).orElseThrow(() -> e);
            return duplicate(row, conversationId, senderId);
        }
    }

    MessagePage list(UUID conversationId, UUID userId, Long before, Long after, Integer limit) {
        conversations.requireMember(conversationId, userId);
        if (before != null && after != null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "Use before or after, not both");
        }
        int size = limit == null ? DEFAULT_LIMIT : Math.clamp(limit, 1, MAX_LIMIT);
        if (after != null) {
            var rows = new ArrayList<>(messages.after(conversationId, after, size + 1));
            boolean hasMore = rows.size() > size;
            var page = rows.subList(0, Math.min(size, rows.size()));
            return new MessagePage(page.stream().map(Message::of).toList(), hasMore);
        }
        var rows = new ArrayList<>(before != null
            ? messages.before(conversationId, before, size + 1)
            : messages.latest(conversationId, size + 1));
        boolean hasMore = rows.size() > size;
        var page = new ArrayList<>(rows.subList(0, Math.min(size, rows.size())));
        Collections.reverse(page);
        return new MessagePage(page.stream().map(Message::of).toList(), hasMore);
    }

    private SendResult duplicate(MessageRepository.MessageRow row, UUID conversationId, UUID senderId) {
        if (!row.conversationId().equals(conversationId)) {
            throw new ApiException(HttpStatus.CONFLICT, "client_msg_id_reused",
                "This clientMsgId was used in another conversation");
        }
        conversations.requireMember(conversationId, senderId);
        return new SendResult(Message.of(row), false);
    }
}
