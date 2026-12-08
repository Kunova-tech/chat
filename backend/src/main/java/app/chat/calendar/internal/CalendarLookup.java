package app.chat.calendar.internal;

import app.chat.calendar.EventLookup;
import app.chat.conversation.ConversationAccess;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** {@link EventLookup} 的实现，看得到的规则和 CalendarService.visible 一样：组织者、明确邀请的人、所属会话的成员。 */
@Component
class CalendarLookup implements EventLookup {

    private final CalendarRepository events;
    private final ConversationAccess conversations;

    CalendarLookup(CalendarRepository events, ConversationAccess conversations) {
        this.events = events;
        this.conversations = conversations;
    }

    @Override
    public Map<UUID, EventBrief> visibleBriefs(UUID userId, Collection<UUID> eventIds) {
        var result = new HashMap<UUID, EventBrief>();
        if (eventIds.isEmpty()) {
            return result;
        }
        var invited = new HashSet<UUID>();
        events.attendees(eventIds).forEach((eventId, rows) -> {
            if (rows.stream().anyMatch(a -> a.invited() && a.userId().equals(userId))) {
                invited.add(eventId);
            }
        });
        var myConversations = new HashSet<>(conversations.conversationIdsOf(userId));
        for (var row : events.findAll(eventIds)) {
            boolean canSee = row.organizerId().equals(userId) || invited.contains(row.id())
                || (row.conversationId() != null && myConversations.contains(row.conversationId()));
            if (canSee) {
                result.put(row.id(), new EventBrief(row.id(), row.title(), row.startsAt(), row.allDay()));
            }
        }
        return result;
    }
}
