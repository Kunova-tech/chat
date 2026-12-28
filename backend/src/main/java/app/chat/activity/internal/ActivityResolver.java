package app.chat.activity.internal;

import app.chat.activity.internal.ActivityDtos.ActivityView;
import app.chat.activity.internal.ActivityDtos.ConversationRef;
import app.chat.activity.internal.ActivityDtos.EventRef;
import app.chat.activity.internal.ActivityDtos.FileRef;
import app.chat.activity.internal.ActivityDtos.MessageRef;
import app.chat.activity.internal.ActivityDtos.Person;
import app.chat.activity.internal.ActivityDtos.ReleaseRef;
import app.chat.activity.internal.ActivityDtos.TeamRef;
import app.chat.activity.internal.ActivityRepository.Row;
import app.chat.calendar.EventLookup;
import app.chat.calendar.EventLookup.EventBrief;
import app.chat.conversation.ConversationAccess;
import app.chat.conversation.ConversationAccess.ConversationBrief;
import app.chat.conversation.MessageLookup;
import app.chat.conversation.MessageLookup.MessageBrief;
import app.chat.file.DriveLookup;
import app.chat.identity.ReleaseLookup;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserSummary;
import app.chat.team.TeamMembership;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

/**
 * 把库里的条目变成接口返回的样子，同时挡掉这个人已经看不到的：
 * 不在那个会话里了、消息已经没有、日历事件删了或看不到了、团队没了或已不是成员。不存正文，都是现查（批量）。
 */
@Component
class ActivityResolver {

    private final MessageLookup messages;
    private final EventLookup events;
    private final TeamMembership teams;
    private final ConversationAccess conversations;
    private final UserDirectory users;
    private final DriveLookup drive;
    private final ReleaseLookup releases;

    ActivityResolver(MessageLookup messages, EventLookup events, TeamMembership teams,
                     ConversationAccess conversations, UserDirectory users, DriveLookup drive,
                     ReleaseLookup releases) {
        this.messages = messages;
        this.events = events;
        this.teams = teams;
        this.conversations = conversations;
        this.users = users;
        this.drive = drive;
        this.releases = releases;
    }

    /** userId 的这些条目里他现在还看得到的（顺序不变）。 */
    List<ActivityView> visibleViews(UUID userId, List<Row> rows) {
        var context = load(rows, row -> userId);
        var myConversations = new HashSet<>(conversations.conversationIdsOf(userId));
        var result = new ArrayList<ActivityView>();
        for (var row : rows) {
            if (visible(row, context, userId, myConversations)) {
                result.add(view(row, context));
            }
        }
        return result;
    }

    /** 没读的条目里他还看得到的有几条。 */
    long countVisible(UUID userId, List<Row> rows) {
        if (rows.isEmpty()) {
            return 0;
        }
        var context = load(rows, row -> userId);
        var myConversations = new HashSet<>(conversations.conversationIdsOf(userId));
        return rows.stream().filter(row -> visible(row, context, userId, myConversations)).count();
    }

    /**
     * 刚记下的条目（可以属于不同的人），不再检查谁看得到，只拼出样子：用来推 activity.created。
     * 事件的标题用邀请的人（组织者，也就是 actor）的身份去查，他一定看得到。
     */
    Map<UUID, ActivityView> freshViews(List<Row> rows) {
        var context = load(rows, row -> row.actorId() != null ? row.actorId() : row.userId());
        var result = new HashMap<UUID, ActivityView>();
        for (var row : rows) {
            if (hasContent(row, context)) {
                result.put(row.id(), view(row, context));
            }
        }
        return result;
    }

    private record Context(Map<UUID, MessageBrief> messages, Map<UUID, ConversationBrief> conversations,
                           Map<UUID, EventBrief> events, Map<UUID, String> teamNames, Map<UUID, UserSummary> people,
                           Map<UUID, DriveLookup.Item> files, Map<UUID, ReleaseLookup.Brief> releases) {
    }

    private Context load(List<Row> rows, Function<Row, UUID> eventViewer) {
        var messageIds = ids(rows, Row::messageId);
        var conversationIds = ids(rows, Row::conversationId);
        var teamIds = ids(rows, Row::teamId);
        var actorIds = ids(rows, Row::actorId);
        var eventsByViewer = new HashMap<UUID, Set<UUID>>();
        for (var row : rows) {
            if (row.eventId() != null) {
                eventsByViewer.computeIfAbsent(eventViewer.apply(row), k -> new HashSet<>()).add(row.eventId());
            }
        }
        var briefs = new HashMap<UUID, EventBrief>();
        eventsByViewer.forEach((viewer, ids) -> briefs.putAll(events.visibleBriefs(viewer, ids)));
        // 网盘里分享的文件按收到的人查：他现在还能不能打开
        var filesByViewer = new HashMap<UUID, Set<UUID>>();
        for (var row : rows) {
            if (row.driveItemId() != null) {
                filesByViewer.computeIfAbsent(row.userId(), k -> new HashSet<>()).add(row.driveItemId());
            }
        }
        var files = new HashMap<UUID, DriveLookup.Item>();
        filesByViewer.forEach((viewer, ids) -> files.putAll(drive.visible(viewer, ids)));
        return new Context(messages.briefs(messageIds), conversations.briefs(conversationIds), briefs,
            teams.names(teamIds), users.findAll(actorIds), files,
            releases.briefs(ids(rows, Row::releaseId)));
    }

    private static Set<UUID> ids(List<Row> rows, Function<Row, UUID> pick) {
        return rows.stream().map(pick).filter(Objects::nonNull).collect(Collectors.toSet());
    }

    /** 这一条要显示的东西还在不在（消息没删光、事件还看得到、团队还在）。 */
    private static boolean hasContent(Row row, Context context) {
        if (row.aboutMessage()) {
            return context.messages().containsKey(row.messageId()) && context.conversations().containsKey(row.conversationId());
        }
        if (row.eventId() != null) {
            return context.events().containsKey(row.eventId());
        }
        if (row.driveItemId() != null) {
            return context.files().containsKey(row.driveItemId());
        }
        if (row.releaseId() != null) {
            return context.releases().containsKey(row.releaseId());
        }
        return row.teamId() != null && context.teamNames().containsKey(row.teamId());
    }

    private boolean visible(Row row, Context context, UUID userId, Set<UUID> myConversations) {
        if (!hasContent(row, context)) {
            return false;
        }
        if (row.aboutMessage()) {
            return myConversations.contains(row.conversationId());
        }
        if (row.eventId() != null || row.driveItemId() != null || row.releaseId() != null) {
            return true;
        }
        return teams.roleOf(row.teamId(), userId).isPresent();
    }

    private static ActivityView view(Row row, Context context) {
        Person actor = null;
        if (row.actorId() != null) {
            var person = context.people().get(row.actorId());
            actor = person == null ? new Person(row.actorId(), "?", null)
                : new Person(person.id(), person.displayName(), person.avatarUrl());
        }
        ConversationRef conversation = null;
        MessageRef message = null;
        if (row.aboutMessage()) {
            var brief = context.conversations().get(row.conversationId());
            conversation = new ConversationRef(brief.id(), brief.type(), brief.name(), brief.teamId());
            var m = context.messages().get(row.messageId());
            message = new MessageRef(m.id(), m.seq(), m.preview(), m.deleted(), m.attachmentCount(), m.voiceMs(),
                m.roundMs(), m.sticker());
        }
        EventRef event = null;
        if (row.eventId() != null) {
            var e = context.events().get(row.eventId());
            event = new EventRef(e.id(), e.title(), e.startsAt(), e.allDay());
        }
        TeamRef team = null;
        if (row.teamId() != null && !row.aboutMessage()) {
            team = new TeamRef(row.teamId(), context.teamNames().get(row.teamId()));
        }
        FileRef file = null;
        if (row.driveItemId() != null) {
            var f = context.files().get(row.driveItemId());
            file = new FileRef(f.id(), f.name(), f.folder());
        }
        ReleaseRef release = null;
        if (row.releaseId() != null) {
            var r = context.releases().get(row.releaseId());
            release = new ReleaseRef(r.id(), r.version(), r.title(), r.titleEn(), r.count());
        }
        return new ActivityView(row.id(), row.kind(), row.createdAt(), row.read(), actor, conversation, message,
            row.emoji(), event, team, file, release);
    }
}
