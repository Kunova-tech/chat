package app.chat.conversation.internal;

import app.chat.conversation.MessageEvents;
import app.chat.conversation.internal.ConversationDtos.Cleared;
import app.chat.conversation.internal.ConversationDtos.MessagesHidden;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.web.ApiException;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 只对自己删除（V39）：删几条消息、清空私聊 / 小群的聊天记录。只是自己看不到，消息本身不动，别人照常看得到；
 * 和撤回（为所有人）是两回事。都不占会话的号，只通知自己的其他设备（messages.hidden / conversation.cleared）。
 */
@Service
class HiddenMessageService {

    private final ConversationService conversations;
    private final ConversationRepository conversationRows;
    private final MessageRepository messages;
    private final EventPusher pusher;
    private final ApplicationEventPublisher events;

    HiddenMessageService(ConversationService conversations, ConversationRepository conversationRows,
                         MessageRepository messages, EventPusher pusher,
                         ApplicationEventPublisher events) {
        this.conversations = conversations;
        this.conversationRows = conversationRows;
        this.messages = messages;
        this.pusher = pusher;
        this.events = events;
    }

    /**
     * 删掉这几条（只对我）。都要在同一个会话里、我是成员（不是成员 404）；哪条不存在 404 message_not_found；
     * 不在同一个会话 400。已经删过的不再通知。
     */
    @Transactional
    void hide(UUID userId, Collection<UUID> messageIds) {
        var ids = messageIds.stream().distinct().toList();
        var rows = messages.findByIds(ids);
        if (rows.size() != ids.size()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "message_not_found", "Message not found");
        }
        var conversationIds = rows.values().stream().map(MessageRepository.MessageRow::conversationId)
            .distinct().toList();
        if (conversationIds.size() != 1) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed",
                "Messages to delete must be in the same conversation");
        }
        var conversationId = conversationIds.getFirst();
        conversations.requireMember(conversationId, userId);
        var added = messages.hide(userId, conversationId, ids, messages.lastSeq(conversationId));
        if (added.isEmpty()) {
            return;
        }
        pusher.push(List.of(userId), RealtimeEvent.of("messages.hidden", conversationId, null,
            new MessagesHidden(added)));
        events.publishEvent(new MessageEvents.MessagesHidden(conversationId, userId, added, 0));
    }

    /**
     * 清空聊天记录（只对我）：只有私聊和小群可以，频道 409 cannot_clear。清到 upToSeq（客户端已经同步到的位置，
     * 之后刚到的新消息不清），同时读到那里（未读数清零）。
     */
    @Transactional
    Cleared clear(UUID conversationId, UUID userId, long upToSeq) {
        var row = conversations.requireMember(conversationId, userId);
        if (row.isChannel()) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_clear", "Only chats can be cleared, not channels");
        }
        // 只是清空：以前「删除聊天」过的也不再藏着（不然清空以后它又从列表里消失了）
        conversationRows.setListHidden(conversationId, userId, false);
        return clearUpTo(row, conversationId, userId, upToSeq);
    }

    /**
     * 删除聊天（只对我，私聊和小群；频道 409 cannot_remove）：清空聊天记录到 upToSeq，并从我的列表里拿掉（也取消置顶）。
     * 小群里我还是成员，只是看不到它。有人之后再发消息、我再找他聊天，聊天回到列表里（以前的记录还是清空的）。
     * 给我的所有设备推 conversation.removed，带清到哪（clearedSeq）：已经收到更新的消息的设备不拿掉它。
     */
    @Transactional
    void removeFromList(UUID conversationId, UUID userId, long upToSeq) {
        var row = conversations.requireMember(conversationId, userId);
        if (row.isChannel()) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_remove", "Only chats can be deleted, not channels");
        }
        var cleared = clearUpTo(row, conversationId, userId, upToSeq);
        conversationRows.unpin(conversationId, userId);
        conversationRows.setListHidden(conversationId, userId, true);
        pusher.push(List.of(userId), RealtimeEvent.of("conversation.removed", conversationId, null, cleared));
    }

    private Cleared clearUpTo(ConversationRepository.ConversationRow row, UUID conversationId, UUID userId, long upToSeq) {
        conversations.markRead(conversationId, userId, upToSeq, false, false);
        var cleared = conversationRows.clear(conversationId, userId, upToSeq);
        if (cleared.isEmpty()) {
            return new Cleared(row.clearedSeq());
        }
        long seq = cleared.get();
        messages.forgetHiddenUpTo(conversationId, userId, seq);
        pusher.push(List.of(userId), RealtimeEvent.of("conversation.cleared", conversationId, null, new Cleared(seq)));
        events.publishEvent(new MessageEvents.MessagesHidden(conversationId, userId, List.of(), seq));
        return new Cleared(seq);
    }
}
