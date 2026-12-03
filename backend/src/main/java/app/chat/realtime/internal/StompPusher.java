package app.chat.realtime.internal;

import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Component
class StompPusher implements EventPusher {

    private static final Logger log = LoggerFactory.getLogger(StompPusher.class);

    private final SimpMessagingTemplate template;

    StompPusher(SimpMessagingTemplate template) {
        this.template = template;
    }

    @Override
    public void push(Collection<UUID> userIds, RealtimeEvent event) {
        var recipients = List.copyOf(userIds);
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    send(recipients, event);
                }
            });
        } else {
            send(recipients, event);
        }
    }

    private void send(List<UUID> recipients, RealtimeEvent event) {
        for (var userId : recipients) {
            try {
                template.convertAndSendToUser(userId.toString(), "/queue/events", event);
            } catch (RuntimeException e) {
                // 推送允许丢，客户端会按 seq 补拉。日志只记事件类型（ADR-0011）
                log.warn("Push {} failed: {}", event.type(), e.getClass().getSimpleName());
            }
        }
    }
}
