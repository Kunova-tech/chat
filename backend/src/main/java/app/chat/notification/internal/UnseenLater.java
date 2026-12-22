package app.chat.notification.internal;

import app.chat.conversation.MessageEvents.MessagePosted;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 因为「正看着这个会话」没发的通知，过一会儿再看一次：读过了就算了，没读就交回去重新决定。
 *
 * <p>手机突然断网、没电时来不及说「我不看了」，服务器要等心跳超时（约 30 秒）才知道连接没了，这期间来的消息不能就这样不提醒。
 * 所以等得要比心跳超时久。同一个会话只留最新一条。只放内存，服务重启就没了。
 */
@Component
class UnseenLater {

    private record Key(UUID userId, UUID conversationId) {
    }

    private final Duration delay;
    private final Map<Key, MessagePosted> waiting = new ConcurrentHashMap<>();
    private final ScheduledExecutorService timer =
        Executors.newSingleThreadScheduledExecutor(r -> Thread.ofPlatform().name("unseen-later").daemon().unstarted(r));

    UnseenLater(@Value("${chat.push.unseen-delay:40s}") Duration delay) {
        this.delay = delay;
    }

    /** 记下没发的这条；到点还没读过就调 unseen（在定时线程上，不要在里面做慢的事） */
    void hold(UUID userId, MessagePosted event, BiConsumer<UUID, MessagePosted> unseen) {
        var key = new Key(userId, event.conversationId());
        // 几条消息在不同线程上处理，晚到的旧消息不能盖掉新的
        waiting.merge(key, event, (old, next) -> next.seq() > old.seq() ? next : old);
        try {
            timer.schedule(() -> {
                // 又来了更新的一条：由它自己的定时来管
                if (waiting.remove(key, event)) {
                    unseen.accept(userId, event);
                }
            }, delay.toMillis(), TimeUnit.MILLISECONDS);
        } catch (RejectedExecutionException e) {
            waiting.remove(key, event); // 服务正在关
        }
    }

    /** 这个人把会话读到了 lastReadSeq */
    void read(UUID userId, UUID conversationId, long lastReadSeq) {
        waiting.computeIfPresent(new Key(userId, conversationId), (key, event) -> event.seq() <= lastReadSeq ? null : event);
    }

    @PreDestroy
    void stop() {
        timer.shutdownNow();
    }
}
