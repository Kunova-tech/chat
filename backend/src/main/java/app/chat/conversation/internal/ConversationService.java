package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.Conversation;
import app.chat.conversation.internal.ConversationDtos.MembersChanged;
import app.chat.conversation.internal.ConversationRepository.ConversationRow;
import app.chat.realtime.EventPusher;
import app.chat.realtime.RealtimeEvent;
import app.chat.shared.web.ApiException;
import app.chat.team.Role;
import app.chat.team.TeamMembership;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 会话：频道、小群、私聊。权限规则（ADR-0010）：
 * - 看内容只看是不是会话成员，团队角色（包括管理员）不给额外权限；
 * - 不是团队成员一律当作团队不存在（404）；
 * - 访客只能待在被拉进去的会话里，不能自己加入公开频道、不能建频道。
 */
@Service
class ConversationService {

    static final int MAX_GROUP_OTHERS = 8;

    private final ConversationRepository conversations;
    private final TeamMembership teams;
    private final EventPusher pusher;

    ConversationService(ConversationRepository conversations, TeamMembership teams, EventPusher pusher) {
        this.conversations = conversations;
        this.teams = teams;
        this.pusher = pusher;
    }

    List<Conversation> list(UUID teamId, UUID userId) {
        requireTeamRole(teamId, userId);
        return withMembers(conversations.listForMember(teamId, userId));
    }

    List<Conversation> joinable(UUID teamId, UUID userId) {
        if (requireTeamRole(teamId, userId) == Role.GUEST) {
            return List.of();
        }
        return withMembers(conversations.joinableChannels(teamId, userId));
    }

    Conversation get(UUID conversationId, UUID userId) {
        return dto(requireMember(conversationId, userId));
    }

    /** 读到的位置只往前走；变了就通知自己的其他设备。 */
    @Transactional
    void markRead(UUID conversationId, UUID userId, long seq) {
        requireMember(conversationId, userId);
        conversations.markRead(conversationId, userId, seq).ifPresent(lastRead ->
            pusher.push(List.of(userId), RealtimeEvent.of("read.updated", conversationId, null,
                new ConversationDtos.ReadUpdated(lastRead))));
    }

    /** 置顶只影响自己；变了就通知自己的其他设备。 */
    @Transactional
    Conversation pin(UUID conversationId, UUID userId, boolean pinned) {
        requireMember(conversationId, userId);
        boolean changed = conversations.setPinned(conversationId, userId, pinned);
        var result = get(conversationId, userId);
        if (changed) {
            pusher.push(List.of(userId), RealtimeEvent.of("conversation.updated", conversationId, null, result));
        }
        return result;
    }

    /** 这个会话的通知设置只影响自己；变了就通知自己的其他设备。 */
    @Transactional
    Conversation setNotifyLevel(UUID conversationId, UUID userId, String level) {
        requireMember(conversationId, userId);
        boolean changed = conversations.setNotifyLevel(conversationId, userId, level);
        var result = get(conversationId, userId);
        if (changed) {
            pusher.push(List.of(userId), RealtimeEvent.of("conversation.updated", conversationId, null, result));
        }
        return result;
    }

    @Transactional
    Conversation createChannel(UUID teamId, UUID userId, String name, String topic, boolean isPrivate) {
        if (requireTeamRole(teamId, userId) == Role.GUEST) {
            throw ApiException.forbidden();
        }
        UUID id;
        try {
            id = conversations.createChannel(teamId, name.trim(), blankToNull(topic), isPrivate, false, userId);
        } catch (DuplicateKeyException e) {
            throw new ApiException(HttpStatus.CONFLICT, "channel_name_taken", "A channel with this name exists");
        }
        conversations.addMember(id, teamId, userId);
        announceAdded(id, List.of(userId));
        return get(id, userId);
    }

    /** 打开和这些人的私聊或小群；同样的成员已经有会话就直接返回它。 */
    @Transactional
    Conversation openDirect(UUID teamId, UUID userId, Collection<UUID> userIds) {
        requireTeamRole(teamId, userId);
        var others = new LinkedHashSet<>(userIds);
        others.remove(userId);
        if (others.isEmpty() || others.size() > MAX_GROUP_OTHERS) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "Pick 1 to 8 other people");
        }
        requireTeamMembers(teamId, others);
        var everyone = new LinkedHashSet<UUID>();
        everyone.add(userId);
        everyone.addAll(others);
        var key = everyone.stream().map(UUID::toString).sorted().collect(Collectors.joining(","));
        var type = others.size() == 1 ? "dm" : "group";

        var created = conversations.createDirect(teamId, type, key, userId);
        if (created.isEmpty()) {
            var existing = conversations.findByMemberKey(teamId, key).orElseThrow();
            return get(existing, userId);
        }
        var id = created.get();
        everyone.forEach(member -> conversations.addMember(id, teamId, member));
        announceAdded(id, everyone);
        return get(id, userId);
    }

    @Transactional
    Conversation join(UUID conversationId, UUID userId) {
        var row = conversations.find(conversationId, userId).orElseThrow(ConversationService::notFound);
        var role = teams.roleOf(row.teamId(), userId).orElseThrow(ConversationService::notFound);
        if (row.member()) {
            return dto(row);
        }
        if (!row.isChannel() || row.isPrivate()) {
            throw notMember();
        }
        if (role == Role.GUEST) {
            throw ApiException.forbidden();
        }
        conversations.addMember(conversationId, row.teamId(), userId);
        announceAdded(conversationId, List.of(userId));
        announceMembers(conversationId, List.of(userId));
        return get(conversationId, userId);
    }

    @Transactional
    void leave(UUID conversationId, UUID userId) {
        var row = requireMember(conversationId, userId);
        if (row.isDefault() || "dm".equals(row.type())) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_leave", "The default channel and DMs can't be left");
        }
        conversations.removeMember(conversationId, userId);
        conversations.clearMemberKey(conversationId);
        announceRemoved(conversationId, userId);
    }

    @Transactional
    Conversation addMembers(UUID conversationId, UUID userId, Collection<UUID> userIds) {
        var row = requireMember(conversationId, userId);
        if ("dm".equals(row.type())) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_add_to_dm",
                "Open a group with these people instead");
        }
        var wanted = new LinkedHashSet<>(userIds);
        requireTeamMembers(row.teamId(), wanted);
        var added = wanted.stream()
            .filter(member -> conversations.addMember(conversationId, row.teamId(), member))
            .toList();
        if (!added.isEmpty()) {
            conversations.clearMemberKey(conversationId);
            announceAdded(conversationId, added);
            announceMembers(conversationId, added);
        }
        return get(conversationId, userId);
    }

    // ---- 团队事件（在团队模块的事务里同步执行） ----

    void createDefaultChannel(UUID teamId, UUID creatorId, String locale) {
        var name = locale != null && locale.startsWith("en") ? "General" : "综合";
        conversations.createChannel(teamId, name, null, false, true, creatorId);
    }

    /** 新成员自动进默认频道；访客只进被拉进去的会话。 */
    void memberJoined(UUID teamId, UUID userId, Role role) {
        if (role == Role.GUEST) {
            return;
        }
        conversations.defaultChannel(teamId).ifPresent(channel -> {
            if (conversations.addMember(channel, teamId, userId)) {
                announceAdded(channel, List.of(userId));
                announceMembers(channel, List.of(userId));
            }
        });
    }

    void memberRemoved(UUID teamId, UUID userId) {
        for (var conversationId : conversations.removeFromTeam(teamId, userId)) {
            conversations.clearMemberKey(conversationId);
            announceRemoved(conversationId, userId);
        }
    }

    // ---- 权限 ----

    /** 会话成员才能看；不存在返回 404，存在但不是成员返回 403。 */
    ConversationRow requireMember(UUID conversationId, UUID userId) {
        var row = conversations.find(conversationId, userId).orElseThrow(ConversationService::notFound);
        if (!row.member()) {
            throw notMember();
        }
        return row;
    }

    private Role requireTeamRole(UUID teamId, UUID userId) {
        return teams.roleOf(teamId, userId).orElseThrow(() ->
            new ApiException(HttpStatus.NOT_FOUND, "team_not_found", "Team not found"));
    }

    private void requireTeamMembers(UUID teamId, Collection<UUID> userIds) {
        var members = new java.util.HashSet<>(teams.memberIds(teamId));
        if (!members.containsAll(userIds)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_team_member", "Everyone must be in the team");
        }
    }

    static ApiException notMember() {
        return new ApiException(HttpStatus.FORBIDDEN, "not_member", "You are not in this conversation");
    }

    private static ApiException notFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "conversation_not_found", "Conversation not found");
    }

    // ---- 推送 ----

    /** 每个人收到的是自己视角的会话（未读数、读到哪不一样）。 */
    private void announceAdded(UUID conversationId, Collection<UUID> userIds) {
        var memberIds = conversations.memberIds(conversationId);
        for (var userId : userIds) {
            conversations.find(conversationId, userId).ifPresent(row ->
                pusher.push(List.of(userId), RealtimeEvent.of("conversation.added", conversationId, null,
                    Conversation.of(row, memberIds))));
        }
    }

    private void announceRemoved(UUID conversationId, UUID userId) {
        pusher.push(List.of(userId), RealtimeEvent.of("conversation.removed", conversationId, null, Map.of()));
        announceMembers(conversationId, List.of(userId));
    }

    /** 成员列表变了，通知会话里其余的人（刚变动的人自己另有 added / removed 事件）。 */
    private void announceMembers(UUID conversationId, Collection<UUID> changed) {
        var memberIds = conversations.memberIds(conversationId);
        var recipients = memberIds.stream().filter(id -> !changed.contains(id)).toList();
        if (!recipients.isEmpty()) {
            pusher.push(recipients, RealtimeEvent.of("conversation.members", conversationId, null,
                new MembersChanged(memberIds)));
        }
    }

    private Conversation dto(ConversationRow row) {
        return Conversation.of(row, conversations.memberIds(row.id()));
    }

    private List<Conversation> withMembers(List<ConversationRow> rows) {
        var members = conversations.memberIds(rows.stream().map(ConversationRow::id).toList());
        return rows.stream().map(row -> Conversation.of(row, members.get(row.id()))).toList();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
