package app.chat.activity.internal;

import app.chat.activity.internal.ActivityRepository.NewItem;
import app.chat.activity.internal.ActivityRepository.Row;
import app.chat.calendar.CalendarEvents.Invited;
import app.chat.conversation.MessageEvents.ConversationRead;
import app.chat.conversation.MessageEvents.MessagePosted;
import app.chat.conversation.MessageEvents.MessagesHidden;
import app.chat.conversation.MessageEvents.ReactionAdded;
import app.chat.conversation.MessageEvents.ReactionRemoved;
import app.chat.conversation.MessageLookup;
import app.chat.file.DriveEvents;
import app.chat.identity.ReleaseEvents;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.team.TeamEvents.MemberJoined;
import app.chat.team.TeamEvents.TeamCreated;
import jakarta.annotation.PreDestroy;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 听别的模块的事件，给相关的人记一条动态并推 activity.created。
 * 都在原来的事务提交之后、由一条后台线程按顺序一件件写库：动态出了问题只记日志，不会让发消息、建事件、加成员失败。
 * 不能在原来的线程上另开事务：监听的时候原来的数据库连接还没还，每个请求就要占两个连接，十来个人同时标记已读
 * 就会互相等满 30 秒，整个后端都回不了请求（ActivityConnectionsTests）。
 * 自己做的事不记。日志里不写消息内容（ADR-0011）。
 */
@Component
class ActivityRecorder {

    private static final Logger log = LoggerFactory.getLogger(ActivityRecorder.class);

    private final ActivityRepository repository;
    private final ActivityResolver resolver;
    private final ActivityService service;
    private final EventPusher pusher;
    private final MessageLookup messages;
    private final TransactionTemplate transaction;
    /** 只有一条线程：先后顺序不乱（先记 @，再因为读到了标已读），最多也只占一个数据库连接 */
    private final ExecutorService worker = Executors.newSingleThreadExecutor(
        Thread.ofPlatform().daemon().name("activity-record").factory());
    /** 刚建的团队 → 建它的管理员：他自己被加进自己建的团队不算动态。 */
    private final Map<UUID, UUID> creators = new ConcurrentHashMap<>();

    ActivityRecorder(ActivityRepository repository, ActivityResolver resolver, ActivityService service,
                     EventPusher pusher, MessageLookup messages, PlatformTransactionManager transactions) {
        this.messages = messages;
        this.repository = repository;
        this.resolver = resolver;
        this.service = service;
        this.pusher = pusher;
        this.transaction = new TransactionTemplate(transactions);
    }

    /** 停机、换版本时把排着的写完再走 */
    @PreDestroy
    void close() throws InterruptedException {
        worker.shutdown();
        if (!worker.awaitTermination(10, TimeUnit.SECONDS)) {
            log.warn("Activity records still queued at shutdown were dropped");
        }
    }

    /** 等前面排着的都写完（测试用） */
    void settle() {
        try {
            worker.submit(() -> { }).get(30, TimeUnit.SECONDS);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(MessagePosted event) {
        // 未接来电的通话记录聊天里已经有了
        if (event.callKind() != null) {
            return;
        }
        // 同一条消息对同一个人既是 @ 又是回复，只记一条，算 @
        var kinds = new LinkedHashMap<UUID, String>();
        var members = event.recipients().keySet();
        for (var id : event.mentionIds()) {
            kinds.put(id, ActivityRepository.MENTION);
        }
        if (event.mentionsAll() && "channel".equals(event.conversationType())) {
            members.forEach(id -> kinds.put(id, ActivityRepository.MENTION));
        }
        if (event.replyToSenderId() != null) {
            kinds.putIfAbsent(event.replyToSenderId(), ActivityRepository.REPLY);
        }
        var items = new ArrayList<NewItem>();
        kinds.forEach((userId, kind) -> {
            if (!userId.equals(event.senderId()) && members.contains(userId)) {
                items.add(new NewItem(userId, kind, event.senderId(), event.conversationId(), event.teamId(),
                    event.messageId(), event.seq(), null, null));
            }
        });
        record("message " + event.messageId(), items);
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(ReactionAdded event) {
        if (event.authorId() == null || event.authorId().equals(event.reactorId())) {
            return;
        }
        record("reaction on " + event.messageId(), List.of(new NewItem(event.authorId(), ActivityRepository.REACTION,
            event.reactorId(), event.conversationId(), event.teamId(), event.messageId(), event.seq(), event.emoji(),
            null)));
    }

    /** 取消了表情：作者那里这个人对这条消息的「回应」删掉（还是别的表情的话不动，换表情时已经更新过了） */
    @TransactionalEventListener(fallbackExecution = true)
    void on(ReactionRemoved event) {
        if (event.authorId() == null || event.authorId().equals(event.reactorId())) {
            return;
        }
        later("Removing activity for reaction on " + event.messageId(), () ->
            service.reactionRemoved(event.authorId(), event.messageId(), event.reactorId(), event.emoji()));
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(Invited event) {
        var items = new ArrayList<NewItem>();
        for (var userId : event.userIds()) {
            if (!userId.equals(event.organizerId())) {
                items.add(new NewItem(userId, ActivityRepository.CALENDAR_INVITE, event.organizerId(), null, null, null,
                    null, null, event.eventId()));
            }
        }
        record("invite to event " + event.eventId(), items);
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(DriveEvents.Shared event) {
        var items = event.recipientIds().stream()
            .filter(userId -> !userId.equals(event.sharerId()))
            .map(userId -> new NewItem(userId, ActivityRepository.FILE_SHARED, event.sharerId(), null, null, null,
                null, null, null, event.itemId()))
            .toList();
        record("drive share " + event.itemId(), items);
    }

    /** 文件评论里 @ 了你、回复了你的评论（ADR-0029）：记一条 file_comment，点了打开那个文件的评论 */
    @TransactionalEventListener(fallbackExecution = true)
    void on(DriveEvents.Commented event) {
        var items = event.recipientIds().stream()
            .filter(userId -> !userId.equals(event.authorId()))
            .map(userId -> new NewItem(userId, ActivityRepository.FILE_COMMENT, event.authorId(), null, null, null,
                null, null, null, event.itemId()))
            .toList();
        record("drive comment " + event.commentId(), items);
    }

    /** 发布了一版更新内容：每个人一条，没有 actor。发布的人自己也有，看得到大家看到的样子 */
    @TransactionalEventListener(fallbackExecution = true)
    void on(ReleaseEvents.Published event) {
        var items = event.recipientIds().stream()
            .map(userId -> new NewItem(userId, ActivityRepository.RELEASE, null, null, null, null, null, null, null,
                null, event.releaseId()))
            .toList();
        record("release " + event.releaseId(), items);
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(TeamCreated event) {
        creators.put(event.teamId(), event.creatorId());
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(MemberJoined event) {
        if (event.onCreate() && event.userId().equals(creators.get(event.teamId()))) {
            creators.remove(event.teamId());
            return;
        }
        // 事件里没有是谁加的（管理员），所以没有 actor
        record("team " + event.teamId(), List.of(new NewItem(event.userId(), ActivityRepository.TEAM_ADDED, null, null,
            event.teamId(), null, null, null, null)));
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(ConversationRead event) {
        later("Marking activity read for conversation " + event.conversationId(), () ->
            service.conversationRead(event.userId(), event.conversationId(), event.lastReadSeq()));
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(MessagesHidden event) {
        later("Removing activity for hidden messages in conversation " + event.conversationId(), () ->
            service.messagesHidden(event.userId(), event.conversationId(), event.messageIds(), event.clearedUpTo()));
    }

    private void record(String what, List<NewItem> items) {
        if (items.isEmpty()) {
            return;
        }
        later("Recording activity for " + what, () -> {
            var rows = new ArrayList<Row>();
            for (var item : items) {
                // 他自己删掉了、清空了的消息，别人再点表情也不提醒：点进去看不到那条
                if (item.messageId() != null
                    && !messages.hiddenFrom(item.userId(), List.of(item.messageId())).isEmpty()) {
                    continue;
                }
                rows.add(repository.insert(item));
            }
            var views = resolver.freshViews(rows);
            for (var row : rows) {
                var view = views.get(row.id());
                if (view != null) {
                    pusher.push(List.of(row.userId()), RealtimeEvent.of("activity.created", null, null, view));
                }
            }
        });
    }

    /** 排进后台线程，在自己的事务里做。出错只记日志 */
    private void later(String what, Runnable work) {
        try {
            worker.execute(() -> {
                try {
                    transaction.executeWithoutResult(status -> work.run());
                } catch (RuntimeException e) {
                    log.error("{} failed", what, e);
                }
            });
        } catch (RejectedExecutionException e) {
            log.warn("{} skipped: shutting down", what);
        }
    }
}
