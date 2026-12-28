package app.chat.activity.internal;

import app.chat.activity.internal.ActivityDtos.ActivityPage;
import app.chat.activity.internal.ActivityDtos.ReadChanged;
import app.chat.activity.internal.ActivityRepository.Cursor;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.web.ApiException;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 动态列表、未读数、标已读。别人的条目一律 404（ADR-0010）。日志里不写消息内容（ADR-0011）。
 */
@Service
class ActivityService {

    static final int PAGE_SIZE = 30;
    /** 一次从库里取多少行来筛：被筛掉的（已经不在会话里等）不占页面的位置。 */
    private static final int BATCH = 100;
    static final int KEEP_PER_USER = 500;
    static final Duration KEEP_FOR = Duration.ofDays(30);
    /** 筛选：全部、没读的，其他每个只看一种动态（@我、回应、日程邀请、被加进团队、更新内容） */
    static final Map<String, String> KIND_FILTERS = Map.of(
        "mentions", "mention", "reactions", "reaction", "invites", "calendar_invite", "teams", "team_added",
        "updates", "release");

    private final ActivityRepository repository;
    private final ActivityResolver resolver;
    private final EventPusher pusher;
    private final Clock clock;

    ActivityService(ActivityRepository repository, ActivityResolver resolver, EventPusher pusher, Clock clock) {
        this.repository = repository;
        this.resolver = resolver;
        this.pusher = pusher;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    ActivityPage list(UUID userId, String filter, String before) {
        var effective = filter == null || filter.isBlank() ? "all" : filter;
        if (!effective.equals("all") && !effective.equals("unread") && !KIND_FILTERS.containsKey(effective)) {
            throw ApiException.invalidField("filter", "invalid", "filter must be all, unread, mentions, reactions, invites, teams or updates");
        }
        var kind = KIND_FILTERS.get(effective);
        var cursor = Cursor.decode(before);
        var items = new ArrayList<ActivityDtos.ActivityView>();
        Cursor next = null;
        while (items.size() < PAGE_SIZE) {
            var rows = repository.page(userId, "unread".equals(effective), kind, cursor, BATCH);
            if (rows.isEmpty()) {
                break;
            }
            var views = resolver.visibleViews(userId, rows);
            int need = PAGE_SIZE - items.size();
            if (views.size() > need) {
                // 这批筛完比页面剩的位置多：在第 need 条那里截断，下一页从它后面开始
                var lastId = views.get(need - 1).id();
                items.addAll(views.subList(0, need));
                for (var row : rows) {
                    if (row.id().equals(lastId)) {
                        next = new Cursor(row.createdAt(), row.id());
                    }
                }
                break;
            }
            items.addAll(views);
            var last = rows.getLast();
            cursor = new Cursor(last.createdAt(), last.id());
            if (rows.size() < BATCH) {
                break;
            }
            if (items.size() == PAGE_SIZE) {
                next = cursor;
            }
        }
        return new ActivityPage(items, next == null ? null : next.encode());
    }

    @Transactional(readOnly = true)
    long unreadCount(UUID userId) {
        return resolver.countVisible(userId, repository.unread(userId));
    }

    @Transactional
    void markRead(UUID userId, UUID id) {
        var row = repository.find(id).filter(r -> r.userId().equals(userId))
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "activity_not_found", "Activity not found"));
        if (repository.markRead(row.id())) {
            pushRead(userId, List.of(row.id()), false);
        }
    }

    @Transactional
    void markAllRead(UUID userId) {
        if (repository.markAllRead(userId) > 0) {
            pushRead(userId, null, true);
        }
    }

    /** 在聊天里读到了 seq（ConversationRead）：这个会话里的 @ 和回复自动算已读。 */
    @Transactional
    void conversationRead(UUID userId, UUID conversationId, long seq) {
        var ids = repository.markReadInConversation(userId, conversationId, seq);
        if (!ids.isEmpty()) {
            pushRead(userId, ids, false);
        }
    }

    /**
     * 打开会话看了（前端在看着这个会话、动态里有未读时发）：这个会话里的「回应」算已读，推 activity.read。
     * 只动自己的条目，不是成员也只是什么都没有，所以不查成员关系。
     */
    @Transactional
    void conversationViewed(UUID userId, UUID conversationId) {
        var ids = repository.markReactionsReadInConversation(userId, conversationId);
        if (!ids.isEmpty()) {
            pushRead(userId, ids, false);
        }
    }

    /**
     * 只对自己删掉了几条消息，或者清空了聊天记录到 clearedUpTo（MessagesHidden）：和这些消息有关的动态删掉，
     * 推 activity.removed 给自己的所有设备。
     */
    @Transactional
    void messagesHidden(UUID userId, UUID conversationId, List<UUID> messageIds, long clearedUpTo) {
        var ids = new ArrayList<UUID>(repository.removeForMessages(userId, messageIds));
        if (clearedUpTo > 0) {
            ids.addAll(repository.removeInConversationUpTo(userId, conversationId, clearedUpTo));
        }
        pushRemoved(userId, ids);
    }

    /** 别人取消了给我这条消息点的表情（ReactionRemoved）：那条「回应」删掉，推 activity.removed。 */
    @Transactional
    void reactionRemoved(UUID userId, UUID messageId, UUID reactorId, String emoji) {
        pushRemoved(userId, repository.removeReaction(userId, messageId, reactorId, emoji));
    }

    private void pushRemoved(UUID userId, List<UUID> ids) {
        if (!ids.isEmpty()) {
            pusher.push(List.of(userId), RealtimeEvent.of("activity.removed", null, null,
                new ActivityDtos.Removed(ids, unreadCount(userId))));
        }
    }

    /** 清理：超过 30 天的、每人超过 500 条的旧条目。返回删了几条。 */
    @Transactional
    int cleanup() {
        return repository.cleanup(clock.instant().minus(KEEP_FOR), KEEP_PER_USER);
    }

    private void pushRead(UUID userId, List<UUID> ids, boolean all) {
        long count = unreadCount(userId);
        var data = new ReadChanged(all ? null : ids, all ? Boolean.TRUE : null, count);
        pusher.push(List.of(userId), RealtimeEvent.of("activity.read", null, null, data));
    }
}
