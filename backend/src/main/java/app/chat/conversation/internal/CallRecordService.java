package app.chat.conversation.internal;

import app.chat.conversation.CallRecords;
import app.chat.conversation.MessageEvents.MessagePosted;
import app.chat.conversation.internal.ConversationDtos.CallInfo;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 通话记录消息：以主叫的名义放进会话，没有正文。和普通消息走同一个计数器和同一个推送事件，
 * 所以断线补拉、实时推送都不用另外处理。对谁算未读、给谁发提醒，由调用方传进来的 missedUserIds 决定。
 */
@Service
class CallRecordService implements CallRecords {

    private final ConversationService conversations;
    private final ConversationRepository conversationRows;
    private final MessageRepository messages;
    private final MessageService messageService;
    private final EventPusher pusher;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;

    CallRecordService(ConversationService conversations, ConversationRepository conversationRows,
                      MessageRepository messages, MessageService messageService, EventPusher pusher,
                      ApplicationEventPublisher events, TransactionTemplate tx) {
        this.conversations = conversations;
        this.conversationRows = conversationRows;
        this.messages = messages;
        this.messageService = messageService;
        this.pusher = pusher;
        this.events = events;
        this.tx = tx;
    }

    @Override
    public UUID record(CallRecord record) {
        return tx.execute(status -> {
            var conversation = conversations.requireMember(record.conversationId(), record.callerId());
            long seq = messages.nextSeq(record.conversationId());
            var info = new CallInfo(record.callId(), record.kind(), record.callerId(), record.answered(),
                record.endReason(), record.durationSeconds(), record.participantCount());
            var row = messages.insertCallRecord(conversation.teamId(), record.conversationId(), seq, record.callerId(),
                info, record.missedUserIds());
            // 主叫自己不算未读
            conversationRows.markRead(record.conversationId(), record.callerId(), seq);
            var levels = conversationRows.notifyLevels(record.conversationId());
            pusher.push(levels.keySet(), RealtimeEvent.of("message.created", record.conversationId(), seq,
                messageService.view(row)));
            if (!record.missedUserIds().isEmpty()) {
                // 只提醒没接到的人，提不提醒照他们对这个会话的通知设置
                Set<UUID> missed = record.missedUserIds();
                var recipients = levels.entrySet().stream().filter(e -> missed.contains(e.getKey()))
                    .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
                events.publishEvent(new MessagePosted(row.id(), conversation.teamId(), record.conversationId(),
                    conversation.type(), conversation.name(), seq, record.callerId(), "", 0, Set.of(), false,
                    recipients, record.kind()));
            }
            return row.id();
        });
    }
}
