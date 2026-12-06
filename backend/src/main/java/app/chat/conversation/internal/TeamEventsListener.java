package app.chat.conversation.internal;

import app.chat.team.TeamEvents.MemberJoined;
import app.chat.team.TeamEvents.MemberRemoved;
import app.chat.team.TeamEvents.TeamChanged;
import app.chat.team.TeamEvents.TeamCreated;
import app.chat.team.TeamEvents.TeamDeleted;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/** 团队变化同步到会话：在团队模块的同一个事务里执行，任何一步失败都整体回滚。 */
@Component
class TeamEventsListener {

    private final ConversationService conversations;

    TeamEventsListener(ConversationService conversations) {
        this.conversations = conversations;
    }

    @EventListener
    void on(TeamCreated event) {
        conversations.createDefaultChannel(event.teamId(), event.creatorId(), event.creatorLocale());
    }

    @EventListener
    void on(MemberJoined event) {
        conversations.memberJoined(event.teamId(), event.userId());
    }

    @EventListener
    void on(MemberRemoved event) {
        conversations.memberRemoved(event.teamId(), event.userId());
    }

    @EventListener
    void on(TeamChanged event) {
        conversations.teamChanged(event.teamId(), event.userIds());
    }

    @EventListener
    void on(TeamDeleted event) {
        conversations.teamDeleted(event.teamId(), event.memberIds());
    }
}
