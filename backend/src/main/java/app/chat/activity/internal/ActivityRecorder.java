package app.chat.activity.internal;

import app.chat.activity.internal.ActivityRepository.NewItem;
import app.chat.activity.internal.ActivityRepository.Row;
import app.chat.calendar.CalendarEvents.Invited;
import app.chat.conversation.MessageEvents.ConversationRead;
import app.chat.conversation.MessageEvents.MessagePosted;
import app.chat.conversation.MessageEvents.MessagesHidden;
import app.chat.conversation.MessageEvents.ReactionAdded;
import app.chat.conversation.MessageEvents.ReactionRemoved;
import app.chat.file.DriveEvents;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.team.TeamEvents.MemberJoined;
import app.chat.team.TeamEvents.TeamCreated;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 听别的模块的事件，给相关的人记一条动态并推 activity.created。
 * 都在原来的事务提交之后、另开一个事务处理：动态出了问题只记日志，不会让发消息、建事件、加成员失败。
 * 自己做的事不记。日志里不写消息内容（ADR-0011）。
 */
@Component
class ActivityRecorder {

    private static final Logger log = LoggerFactory.getLogger(ActivityRecorder.class);

    private final ActivityRepository repository;
    private final ActivityResolver resolver;
    private final ActivityService service;
    private final EventPusher pusher;
    private final TransactionTemplate transaction;
    /** 刚建的团队 → 建它的管理员：他自己被加进自己建的团队不算动态。 */
    private final Map<UUID, UUID> creators = new ConcurrentHashMap<>();

    ActivityRecorder(ActivityRepository repository, ActivityResolver resolver, ActivityService service,
                     EventPusher pusher, PlatformTransactionManager transactions) {
        this.repository = repository;
        this.resolver = resolver;
        this.service = service;
        this.pusher = pusher;
        this.transaction = new TransactionTemplate(transactions);
        this.transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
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
        try {
            transaction.executeWithoutResult(status ->
                service.reactionRemoved(event.authorId(), event.messageId(), event.reactorId(), event.emoji()));
        } catch (RuntimeException e) {
            log.error("Removing activity for reaction on {} failed", event.messageId(), e);
        }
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
        try {
            transaction.executeWithoutResult(status ->
                service.conversationRead(event.userId(), event.conversationId(), event.lastReadSeq()));
        } catch (RuntimeException e) {
            log.error("Marking activity read for conversation {} failed", event.conversationId(), e);
        }
    }

    @TransactionalEventListener(fallbackExecution = true)
    void on(MessagesHidden event) {
        try {
            transaction.executeWithoutResult(status -> service.messagesHidden(event.userId(), event.conversationId(),
                event.messageIds(), event.clearedUpTo()));
        } catch (RuntimeException e) {
            log.error("Removing activity for hidden messages in conversation {} failed", event.conversationId(), e);
        }
    }

    private void record(String what, List<NewItem> items) {
        if (items.isEmpty()) {
            return;
        }
        try {
            transaction.executeWithoutResult(status -> {
                var rows = new ArrayList<Row>();
                for (var item : items) {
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
        } catch (RuntimeException e) {
            log.error("Recording activity for {} failed", what, e);
        }
    }
}
