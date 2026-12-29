package app.chat.conversation.internal;

import app.chat.conversation.ChannelEvents;
import app.chat.conversation.ChannelPosting;
import app.chat.conversation.MessageAttachments;
import app.chat.conversation.MessageEvents;
import app.chat.conversation.internal.ConversationDtos.ChannelSettings;
import app.chat.conversation.internal.ConversationDtos.Conversation;
import app.chat.conversation.internal.ConversationDtos.MembersChanged;
import app.chat.conversation.internal.ConversationDtos.PinnedMessage;
import app.chat.conversation.internal.ConversationDtos.SystemEvent;
import app.chat.conversation.internal.ConversationRepository.ConversationRow;
import app.chat.identity.UserDirectory;
import app.chat.identity.UserEvents.UserDeleted;
import app.chat.realtime.EventPusher;
import app.chat.realtime.Presence;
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
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 会话：频道、小群、私聊。权限规则（ADR-0010）：
 * - 看内容只看是不是会话成员，团队角色（包括管理员）不给额外权限；
 * - 不是团队成员一律当作团队不存在（404）；私聊和小群不属于团队，只看是不是会话成员，不是成员就当它不存在（404）；
 * - 建频道要团队负责人，或者自己也在团队里的公司管理员；公司管理员不是团队成员就看不到、也建不了频道（ADR-0019）。
 *   改频道设置、在公告模式的频道里发消息也是这些人（{@link #isLeader}）。
 */
@Service
class ConversationService implements ChannelPosting {

    static final int MAX_GROUP_OTHERS = 8;
    /** 一个小群（群组）最多几个人，拉人超过就 409 group_full */
    static final int MAX_GROUP_MEMBERS = 200;

    private final ConversationRepository conversations;
    private final TeamMembership teams;
    private final EventPusher pusher;
    private final UserDirectory users;
    private final ApplicationEventPublisher events;
    private final MessageAttachments attachments;
    private final Presence presence;
    /** 「正在输入」：每个人在每个会话上次推出去的时间（纳秒），用来限频。只在内存里，重启就没了 */
    private final java.util.concurrent.ConcurrentHashMap<String, Long> lastTyping = new java.util.concurrent.ConcurrentHashMap<>();
    /** 同一个人在同一个会话里，「正在输入」最多每 2 秒推一次（客户端每 3 秒报一次，这里再兜个底） */
    static final long TYPING_GAP_NANOS = 2_000_000_000L;

    ConversationService(ConversationRepository conversations, TeamMembership teams, EventPusher pusher,
                        UserDirectory users, ApplicationEventPublisher events, MessageAttachments attachments,
                        Presence presence) {
        this.conversations = conversations;
        this.teams = teams;
        this.pusher = pusher;
        this.users = users;
        this.events = events;
        this.attachments = attachments;
        this.presence = presence;
    }

    record OpenResult(Conversation conversation, boolean created) {
    }

    /**
     * 小群里要留一条系统消息（有人拉人进来、有人退出）。会话模块内部事件：MessageService 在同一个事务里同步写，
     * 这里不直接调 MessageService（它依赖本类，会成环）。
     */
    record GroupLine(UUID conversationId, UUID senderId, ConversationDtos.SystemEvent event) {
    }

    List<Conversation> list(UUID teamId, UUID userId) {
        requireTeamRole(teamId, userId);
        return withMembers(conversations.listForMember(teamId, userId));
    }

    /** 我所在的私聊和小群，不分团队。 */
    List<Conversation> listChats(UUID userId) {
        return withMembers(conversations.listChats(userId));
    }

    List<Conversation> joinable(UUID teamId, UUID userId) {
        requireTeamRole(teamId, userId);
        return withMembers(conversations.joinableChannels(teamId, userId));
    }

    Conversation get(UUID conversationId, UUID userId) {
        return dto(requireMember(conversationId, userId));
    }

    /**
     * 读到的位置只往前走；变了就通知自己的其他设备（安卓 App 经通知模块清掉那个会话的通知），
     * 再把新位置推给其他在职的成员（read.receipt）。私聊、小群、频道、话题都一样。
     * 显示为离线的人读了不推，换回来以后再打开那个会话才推。late 是补报的、hidden 是页面说读的那一刻显示为离线
     * （补报时可能已经换回来了），见 ConversationRepository.markRead。
     */
    @Transactional
    void markRead(UUID conversationId, UUID userId, long seq, boolean late, boolean hidden) {
        var before = requireMember(conversationId, userId).lastReadSeq();
        conversations.markRead(conversationId, userId, seq, late, hidden || isHidden(userId)).ifPresent(move -> {
            pusher.push(List.of(userId), RealtimeEvent.of("read.updated", conversationId, null,
                new ConversationDtos.ReadUpdated(move.lastRead(), move.hidden())));
            if (move.lastRead() > before) {
                events.publishEvent(new MessageEvents.ConversationRead(conversationId, userId, move.lastRead()));
            }
            if (move.visibleMoved()) {
                pushReceipt(conversationId, userId, move.visible());
            }
        });
    }

    /** 设了「显示为离线」：读了、在打字都不告诉别人，也看不到别人读没读 */
    private boolean isHidden(UUID userId) {
        return !presence.hiddenAmong(List.of(userId)).isEmpty();
    }

    /**
     * 「正在输入」：不存库、不带内容，只告诉这个会话里其他在职的成员「谁开始 / 停止打字」（事件 typing）。
     * 不是成员 404（和别的会话接口一样）。开始打字的上报同一个人同一个会话 2 秒内只推一次；停止的总是推。显示为离线的人都不推。
     * 客户端几秒没再收到就自己收起（见 docs/events.md），所以丢一条没关系。
     */
    void typing(UUID conversationId, UUID userId, boolean typing) {
        requireMember(conversationId, userId);
        if (isHidden(userId)) {
            return;
        }
        var key = userId + ":" + conversationId;
        var now = System.nanoTime();
        if (typing) {
            var last = lastTyping.get(key);
            if (last != null && now - last < TYPING_GAP_NANOS) {
                return;
            }
            if (lastTyping.size() > 50_000) {
                lastTyping.clear(); // 只是限频用的，清掉最多多推几次
            }
            lastTyping.put(key, now);
        } else {
            lastTyping.remove(key);
        }
        var others = new java.util.ArrayList<>(conversations.memberIds(conversationId));
        others.remove(userId);
        var targets = users.activeAmong(others);
        if (!targets.isEmpty()) {
            pusher.push(targets, RealtimeEvent.of("typing", conversationId, null, new ConversationDtos.Typing(userId, typing)));
        }
    }

    private void pushReceipt(UUID conversationId, UUID readerId, long lastRead) {
        var others = new java.util.ArrayList<>(conversations.memberIds(conversationId));
        others.remove(readerId);
        if (others.isEmpty()) {
            return;
        }
        var targets = new java.util.ArrayList<>(users.activeAmong(others));
        targets.removeAll(presence.hiddenAmong(targets));
        if (!targets.isEmpty()) {
            pusher.push(targets, RealtimeEvent.of("read.receipt", conversationId, null,
                new ConversationDtos.ReadReceipt(readerId, lastRead)));
        }
    }

    /**
     * 其他人读到哪（私聊、小群、频道、话题）：列出现在的成员里账号在职的每个人，「已读 n/m」的 m 算上所有人。
     * 没有单独的开关（2026-12-18 去掉了「发送已读回执」）；自己显示为离线时看不到别人的，给空的。标为未读的人还算读到过原来的地方。
     */
    ConversationDtos.ReadsResponse reads(UUID conversationId, UUID userId) {
        requireMember(conversationId, userId);
        if (isHidden(userId)) {
            return new ConversationDtos.ReadsResponse(List.of());
        }
        var reads = conversations.memberReads(conversationId);
        reads.remove(userId);
        var active = users.activeAmong(reads.keySet());
        return new ConversationDtos.ReadsResponse(reads.entrySet().stream()
            .filter(e -> active.contains(e.getKey()))
            .map(e -> new ConversationDtos.ReadEntry(e.getKey(), e.getValue()))
            .toList());
    }

    /** 谁读到了第 seq 条、几点读的，和 reads 一样只列在职的其他成员。看不看得到这条由调用的地方查（MessageService.reads） */
    ConversationDtos.MessageReads messageReads(UUID conversationId, long seq, UUID userId) {
        if (isHidden(userId)) {
            return new ConversationDtos.MessageReads(List.of());
        }
        var reads = conversations.messageReads(conversationId, seq, userId);
        var active = users.activeAmong(reads.stream().map(ConversationDtos.MessageRead::userId).toList());
        return new ConversationDtos.MessageReads(reads.stream().filter(r -> active.contains(r.userId())).toList());
    }

    /** 两个相邻置顶的位置比这个还近，就先把这一批重新编号。 */
    private static final double MIN_PIN_GAP = 1e-9;

    /**
     * 置顶、取消置顶、调整置顶顺序，都只影响自己；变了就通知自己的其他设备。
     * afterId 是同一视图里我置顶的另一个会话：放到它后面；不带就放到最上面。
     */
    @Transactional
    Conversation pin(UUID conversationId, UUID userId, boolean pinned, UUID afterId) {
        requireMember(conversationId, userId);
        var changedIds = new java.util.ArrayList<UUID>();
        if (!pinned) {
            if (conversations.unpin(conversationId, userId)) {
                changedIds.add(conversationId);
            }
        } else {
            var others = new java.util.ArrayList<>(conversations.pinnedInSameView(conversationId, userId));
            others.removeIf(e -> e.id().equals(conversationId));
            double position;
            if (afterId == null) {
                position = others.isEmpty() ? 1 : others.get(0).position() - 1;
            } else {
                int index = -1;
                for (int i = 0; i < others.size(); i++) {
                    if (others.get(i).id().equals(afterId)) {
                        index = i;
                    }
                }
                if (index < 0) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_pin_position",
                        "afterId must be another conversation you pinned in the same list");
                }
                if (index + 1 < others.size()
                    && others.get(index + 1).position() - others.get(index).position() < MIN_PIN_GAP) {
                    // 挤得放不下了：把别的置顶按现在的顺序重新编成 1..n
                    for (int i = 0; i < others.size(); i++) {
                        if (conversations.setPinPosition(others.get(i).id(), userId, i + 1)) {
                            changedIds.add(others.get(i).id());
                        }
                        others.set(i, new ConversationRepository.PinEntry(others.get(i).id(), i + 1));
                    }
                }
                position = index + 1 < others.size()
                    ? (others.get(index).position() + others.get(index + 1).position()) / 2
                    : others.get(index).position() + 1;
            }
            if (conversations.setPinPosition(conversationId, userId, position)) {
                changedIds.add(conversationId);
            }
        }
        var result = get(conversationId, userId);
        for (var id : changedIds) {
            var view = id.equals(conversationId) ? result : get(id, userId);
            pusher.push(List.of(userId), RealtimeEvent.of("conversation.updated", id, null, view));
        }
        return result;
    }

    /**
     * 「最近」按这个顺序手动排（只影响自己）。每个都要是自己在的聊天：不是成员 404，频道 400。
     * 列表里置顶的顺便取消置顶。通知自己的所有设备（chats.order，取消置顶的另发 conversation.updated）。
     */
    @Transactional
    void setRecentOrder(UUID userId, List<UUID> ids) {
        if (new java.util.HashSet<>(ids).size() != ids.size()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_recent_order", "ids must not repeat");
        }
        var chats = new java.util.HashSet<>(conversations.chatsAmong(userId, ids));
        if (chats.size() != ids.size()) {
            var channels = conversations.channelsAmong(userId, ids);
            if (chats.size() + channels.size() == ids.size()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_recent_order", "only chats can be ordered");
            }
            throw notFound();
        }
        pushUnpinned(userId, conversations.setListOrder(userId, null, ids));
        pusher.push(List.of(userId), RealtimeEvent.of("chats.order", null, null, new ConversationDtos.RecentOrder(ids)));
    }

    /** 「最近」回到按时间排（团队的频道顺序不动）；本来就是就什么都不做。 */
    @Transactional
    void clearRecentOrder(UUID userId) {
        if (conversations.clearListOrder(userId, null)) {
            pusher.push(List.of(userId), RealtimeEvent.of("chats.order", null, null, new ConversationDtos.RecentOrder(List.of())));
        }
    }

    /**
     * 这个团队的「频道」按这个顺序手动排（只影响自己）。不在团队 404；每个都要是这个团队里我加入了的频道：
     * 聊天、重复 400，别的（没加入的、别的团队的、不存在的）404。列表里置顶的顺便取消置顶。通知自己的所有设备（channels.order）。
     */
    @Transactional
    void setChannelOrder(UUID userId, UUID teamId, List<UUID> ids) {
        requireTeamRole(teamId, userId);
        if (new java.util.HashSet<>(ids).size() != ids.size()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_channel_order", "ids must not repeat");
        }
        var channels = new java.util.HashSet<>(conversations.channelsOfTeamAmong(userId, teamId, ids));
        if (channels.size() != ids.size()) {
            if (!conversations.chatsAmong(userId, ids).isEmpty()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_channel_order", "only channels can be ordered");
            }
            throw notFound();
        }
        pushUnpinned(userId, conversations.setListOrder(userId, teamId, ids));
        pusher.push(List.of(userId),
            RealtimeEvent.of("channels.order", null, null, new ConversationDtos.ChannelOrder(teamId, ids)));
    }

    /**
     * 这个频道的话题（或者话题、工作组的子话题）按这个顺序排（只影响自己，左栏里的顺序）。不在里面 404；聊天、子话题 400 not_a_channel；
     * 重复 400；每个都要是这个频道里我在的话题，不然 404。
     * 不在频道、只在它的工作组里的人也能排自己的那几个工作组。通知自己的所有设备（topics.order）。
     */
    @Transactional
    void setTopicOrder(UUID userId, UUID channelId, List<UUID> ids) {
        var allMine = !ids.isEmpty() && conversations.topicsOfChannelAmong(userId, channelId, ids).size() == ids.size();
        var channel = allMine
            ? conversations.find(channelId, userId).orElseThrow(ConversationService::notFound)
            : requireMember(channelId, userId);
        if (!channel.isChannel() || channel.isSubtopic()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_channel", "Only a channel's topics can be ordered");
        }
        if (new java.util.HashSet<>(ids).size() != ids.size()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_topic_order", "ids must not repeat");
        }
        if (!allMine && !ids.isEmpty()) {
            throw notFound();
        }
        conversations.setTopicOrder(userId, channelId, ids);
        pusher.push(List.of(userId),
            RealtimeEvent.of("topics.order", null, null, new ConversationDtos.TopicOrder(channelId, ids)));
    }

    /** 这个团队的「频道」回到默认顺序；本来就是就什么都不做。 */
    @Transactional
    void clearChannelOrder(UUID userId, UUID teamId) {
        requireTeamRole(teamId, userId);
        if (conversations.clearListOrder(userId, teamId)) {
            pusher.push(List.of(userId),
                RealtimeEvent.of("channels.order", null, null, new ConversationDtos.ChannelOrder(teamId, List.of())));
        }
    }

    /** 排顺序时顺便取消了置顶的会话：各发一个 conversation.updated 给自己的设备 */
    private void pushUnpinned(UUID userId, List<UUID> unpinned) {
        for (var id : unpinned) {
            pusher.push(List.of(userId), RealtimeEvent.of("conversation.updated", id, null, get(id, userId)));
        }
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

    /**
     * 建频道（团队的负责人，或者自己也在这个团队里的公司管理员；普通成员 403）。
     * 标准频道：团队全员都进来（之后新进团队的人也自动进来）。私密频道：自己加上 memberIds 里的人，
     * 只能是团队里的人（不然 400 not_team_member，进团队在管理后台）。
     * 页面上建的都是私密频道，标准频道只剩默认频道。
     */
    @Transactional
    Conversation createChannel(UUID teamId, UUID userId, String name, String topic, boolean isPrivate,
                               Collection<UUID> memberIds, String icon) {
        requireLeader(teamId, userId);
        var cleanTopic = blankToNull(topic);
        if (cleanTopic != null && cleanTopic.length() > ChannelSettings.MAX_TOPIC) {
            throw ApiException.invalidField("topic", "length", "Descriptions are at most 200 characters");
        }
        var cleanIcon = blankToNull(icon);
        if (cleanIcon != null && !ReactionEmoji.isValid(cleanIcon)) {
            throw ApiException.invalidField("icon", "invalid", "The icon must be one emoji");
        }
        var everyone = new LinkedHashSet<UUID>();
        everyone.add(userId);
        if (isPrivate) {
            var picked = memberIds == null ? List.<UUID>of() : memberIds;
            requireActiveColleagues(userId, picked);
            everyone.addAll(picked);
        } else {
            everyone.addAll(teams.memberIds(teamId));
        }
        UUID id;
        try {
            id = conversations.createChannel(teamId, name.trim(), cleanTopic, isPrivate, false, userId);
        } catch (DuplicateKeyException e) {
            throw new ApiException(HttpStatus.CONFLICT, "channel_name_taken", "A channel with this name exists");
        }
        if (cleanIcon != null) {
            conversations.setTopicIcon(id, cleanIcon);
        }
        requireTeamMembers(teamId, everyone);
        everyone.forEach(member -> conversations.addMember(id, teamId, member));
        announceAdded(id, everyone);
        return get(id, userId);
    }

    /**
     * 打开和这些人的私聊或小群（整个公司的聊天，不属于团队）；同样的成员已经有会话就直接返回它。
     * 对方必须是自己公司的在职账号，不要求在同一个团队。
     */
    @Transactional
    OpenResult openChat(UUID userId, Collection<UUID> userIds) {
        var others = new LinkedHashSet<>(userIds);
        others.remove(userId);
        if (others.isEmpty() || others.size() > MAX_GROUP_OTHERS) {
            throw ApiException.invalidField("userIds", "length", "Pick 1 to 8 other people");
        }
        requireActiveColleagues(userId, others);
        var everyone = new LinkedHashSet<UUID>();
        everyone.add(userId);
        everyone.addAll(others);
        var key = everyone.stream().map(UUID::toString).sorted().collect(Collectors.joining(","));
        var type = others.size() == 1 ? "dm" : "group";

        var created = conversations.createChat(type, key, userId);
        if (created.isEmpty()) {
            var existing = conversations.findChatByMemberKey(key).orElseThrow();
            // 以前「删除聊天」过：再找他聊天，聊天回到自己的列表里
            conversations.setListHidden(existing, userId, false);
            return new OpenResult(get(existing, userId), false);
        }
        var id = created.get();
        everyone.forEach(member -> conversations.addMember(id, null, member));
        announceAdded(id, everyone);
        return new OpenResult(get(id, userId), true);
    }

    /**
     * 打开「我的笔记」（跟自己聊天）：每人一个，没有就建。只有自己一个成员，所以没有未读、推送、已读、正在输入
     * （这些都只算别人）；不能拉人、退出、打电话。以前「删除聊天」过，打开时回到自己的列表里。
     */
    @Transactional
    OpenResult openSelf(UUID userId) {
        var key = userId.toString();
        var created = conversations.createChat("self", key, userId);
        if (created.isEmpty()) {
            var existing = conversations.findChatByMemberKey(key).orElseThrow();
            conversations.setListHidden(existing, userId, false);
            return new OpenResult(get(existing, userId), false);
        }
        var id = created.get();
        conversations.addMember(id, null, userId);
        announceAdded(id, List.of(userId));
        return new OpenResult(get(id, userId), true);
    }

    /**
     * 新建群组：有群名，总是新建（同样的人也可以有好几个群，各聊各的事）。
     * 群名去掉首尾空格后不能是空的；其他人同样必须是在职同事。
     */
    @Transactional
    Conversation createGroup(UUID userId, String name, Collection<UUID> userIds) {
        var cleanName = name == null ? "" : name.strip();
        if (cleanName.isEmpty()) {
            throw ApiException.invalidField("name", "blank", "A group needs a name");
        }
        var others = new LinkedHashSet<>(userIds);
        others.remove(userId);
        if (others.isEmpty()) {
            throw ApiException.invalidField("userIds", "length", "Pick at least 1 other person");
        }
        requireActiveColleagues(userId, others);
        var everyone = new LinkedHashSet<UUID>();
        everyone.add(userId);
        everyone.addAll(others);
        var id = conversations.createNamedGroup(cleanName, userId);
        everyone.forEach(member -> conversations.addMember(id, null, member));
        announceAdded(id, everyone);
        return get(id, userId);
    }

    @Transactional
    Conversation join(UUID conversationId, UUID userId) {
        var row = conversations.find(conversationId, userId).orElseThrow(ConversationService::notFound);
        if (!row.isChannel()) {
            // 聊天只有成员才知道它存在
            if (row.member()) {
                return dto(row);
            }
            throw notFound();
        }
        teams.roleOf(row.teamId(), userId).orElseThrow(ConversationService::notFound);
        if (row.member()) {
            return dto(row);
        }
        if (row.isPrivate() || row.isTopic()) {
            // 话题的成员跟着频道，不能单独加入
            // 私密频道：没被拉进来的人当它不存在
            throw notFound();
        }
        conversations.addMember(conversationId, row.teamId(), userId);
        announceAdded(conversationId, List.of(userId));
        announceMembers(conversationId, List.of(userId));
        topicsJoined(conversationId, row.teamId(), List.of(userId));
        return get(conversationId, userId);
    }

    /**
     * 自己退出。标准频道（团队全员都在）和私聊退不了。
     * 群主退群：群主自动转给最早进群的管理员，没有管理员就给最早进群的成员（都优先在职的），群里留两行提示。
     */
    @Transactional
    void leave(UUID conversationId, UUID userId) {
        var row = requireMember(conversationId, userId);
        if ((row.isChannel() && !row.isPrivate()) || "dm".equals(row.type()) || row.isSelf()) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_leave", "Standard channels and DMs can't be left");
        }
        if (row.isTopic()) {
            throw topicMembers();
        }
        if (row.isGroup()) {
            row = lockedGroup(conversationId, userId);
        } else {
            conversations.lock(conversationId);
        }
        conversations.removeMember(conversationId, userId);
        conversations.clearMemberKey(conversationId);
        announceRemoved(conversationId, userId);
        topicsLeft(conversationId, userId);
        if (row.isChannel()) {
            // 频道主自己退出了：接手的负责人进工作组
            managersJoinWorkgroups(conversationId);
        }
        if (row.isGroup()) {
            events.publishEvent(new GroupLine(conversationId, userId, SystemEvent.groupMemberLeft()));
            if (userId.equals(row.ownerId())) {
                var next = pickNextOwner(conversationId, userId);
                conversations.setOwner(conversationId, next);
                if (next != null) {
                    conversations.setGroupAdmin(conversationId, next, false);
                    events.publishEvent(new GroupLine(conversationId, userId,
                        SystemEvent.member("group_owner_changed", next)));
                }
                pushGroup(conversationId);
            }
        }
    }

    /**
     * 管理员删除了这个员工：和他自己退群一样移出每个小群（群主自动转给别人，群里留提示）。
     * 频道由团队模块的 MemberRemoved 收拾；私聊留着，对方还看得到以前的消息。
     */
    @EventListener
    void on(UserDeleted event) {
        var userId = event.userId();
        for (var conversationId : conversations.conversationIdsOf(userId)) {
            var row = conversations.find(conversationId, userId).orElse(null);
            if (row != null && row.member() && row.isGroup() && !row.isTopic()) {
                leave(conversationId, userId);
            }
        }
    }

    /** 群主走了以后接手的人：管理员优先，再按进群早晚，在职的优先；群里没人了是 null。 */
    private UUID pickNextOwner(UUID conversationId, UUID leaverId) {
        var candidates = conversations.ownerCandidates(conversationId);
        var active = users.colleaguesAmong(leaverId, candidates);
        return candidates.stream().filter(active::contains).findFirst()
            .orElse(candidates.isEmpty() ? null : candidates.get(0));
    }

    // ---- 群组：群主、管理员、踢人、转让、锁定、解散 ----

    /**
     * 把人移出小群。群主能移任何人，管理员只能移普通成员（不能移群主和别的管理员）：不然 403。
     * 移的是自己就是退群。本来就不在群里的什么都不做。
     */
    private void removeFromGroup(UUID conversationId, UUID userId, UUID targetId) {
        if (targetId.equals(userId)) {
            leave(conversationId, userId);
            return;
        }
        var row = lockedGroup(conversationId, userId);
        requireGroupManager(row, userId);
        if (targetId.equals(row.ownerId()) || (row.adminIds().contains(targetId) && !userId.equals(row.ownerId()))) {
            throw ApiException.forbidden();
        }
        if (conversations.removeMember(conversationId, targetId)) {
            conversations.clearMemberKey(conversationId);
            announceRemoved(conversationId, targetId);
            events.publishEvent(new GroupLine(conversationId, userId, SystemEvent.member("group_member_removed", targetId)));
            if (row.adminIds().contains(targetId)) {
                pushGroup(conversationId);
            }
        }
    }

    /** 设、取消群管理员：只有群主（不然 403）。对方得在群里（400 not_group_member），群主自己不用设。没变化什么都不做。 */
    @Transactional
    Conversation setGroupAdmin(UUID conversationId, UUID userId, UUID targetId, boolean admin) {
        var row = lockedGroup(conversationId, userId);
        requireGroupOwner(row, userId);
        if (!conversations.memberIds(conversationId).contains(targetId)) {
            throw notGroupMember();
        }
        if (targetId.equals(row.ownerId())) {
            throw new ApiException(HttpStatus.CONFLICT, "is_owner", "The owner already manages the group");
        }
        if (conversations.setGroupAdmin(conversationId, targetId, admin)) {
            events.publishEvent(new GroupLine(conversationId, userId,
                SystemEvent.member(admin ? "group_admin_added" : "group_admin_removed", targetId)));
            pushGroup(conversationId);
        }
        return get(conversationId, userId);
    }

    /** 转让群主：只有群主（403）。对方得是群里的在职同事（400）；原群主变成管理员。转给自己什么都不做。 */
    @Transactional
    Conversation transferOwner(UUID conversationId, UUID userId, UUID targetId) {
        var row = lockedGroup(conversationId, userId);
        requireGroupOwner(row, userId);
        if (targetId.equals(userId)) {
            return get(conversationId, userId);
        }
        if (!conversations.memberIds(conversationId).contains(targetId)) {
            throw notGroupMember();
        }
        requireActiveColleagues(userId, List.of(targetId));
        conversations.setOwner(conversationId, targetId);
        conversations.setGroupAdmin(conversationId, targetId, false);
        conversations.setGroupAdmin(conversationId, userId, true);
        events.publishEvent(new GroupLine(conversationId, userId, SystemEvent.member("group_owner_changed", targetId)));
        pushGroup(conversationId);
        return get(conversationId, userId);
    }

    /** 锁定、解锁「只有群主和管理员能改群名、图标、拉人」：群主和管理员才能改（403）。没变化什么都不做。 */
    @Transactional
    Conversation setManagePolicy(UUID conversationId, UUID userId, String policy) {
        var row = lockedGroup(conversationId, userId);
        requireGroupManager(row, userId);
        if (!policy.equals(row.managePolicy())) {
            conversations.setManagePolicy(conversationId, policy);
            events.publishEvent(new GroupLine(conversationId, userId,
                new SystemEvent("admins".equals(policy) ? "group_locked" : "group_unlocked", null)));
            pushGroup(conversationId);
        }
        return get(conversationId, userId);
    }

    /**
     * 解散群：只有群主（403）。消息、文件、群图标一起删，删了找不回来。删之前给群里所有人推 conversation.removed
     * （提交后才送出去），文件模块和群图标记下要删的文件。
     */
    @Transactional
    void dissolveGroup(UUID conversationId, UUID userId) {
        var row = lockedGroup(conversationId, userId);
        requireGroupOwner(row, userId);
        var members = conversations.memberIds(conversationId);
        events.publishEvent(new ChannelEvents.ChatDeleted(conversationId));
        pusher.push(members, RealtimeEvent.of("conversation.removed", conversationId, null, Map.of()));
        conversations.delete(conversationId);
    }

    /** 小群的群主、管理员、锁定设置变了：推给群里所有人 conversation.group。 */
    private void pushGroup(UUID conversationId) {
        var members = conversations.memberIds(conversationId);
        if (members.isEmpty()) {
            return;
        }
        conversations.find(conversationId, members.get(0)).ifPresent(row ->
            pusher.push(members, RealtimeEvent.of("conversation.group", conversationId, null,
                new ConversationDtos.GroupRolesChanged(row.ownerId(), row.adminIds(), row.managePolicy()))));
    }

    /** 是成员（不然 404）、是小群（不然 400 not_a_group），锁住会话行后再读一次（避免同时转让、踢人打架）。 */
    private ConversationRow lockedGroup(UUID conversationId, UUID userId) {
        var row = requireMember(conversationId, userId);
        if (!row.isGroup()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_group", "Only group chats have owners and admins");
        }
        conversations.lock(conversationId);
        return requireMember(conversationId, userId);
    }

    private static void requireGroupOwner(ConversationRow row, UUID userId) {
        if (!userId.equals(row.ownerId())) {
            throw ApiException.forbidden();
        }
    }

    private static void requireGroupManager(ConversationRow row, UUID userId) {
        if (!row.isGroupManager(userId)) {
            throw ApiException.forbidden();
        }
    }

    /** 改群名、群图标、拉人：群锁定了（managePolicy = admins）只有群主和管理员能做，不然 403。 */
    static void requireGroupEditor(ConversationRow row, UUID userId) {
        if (row.isGroup() && "admins".equals(row.managePolicy()) && !row.isGroupManager(userId)) {
            throw ApiException.forbidden();
        }
    }

    private static ApiException notGroupMember() {
        return new ApiException(HttpStatus.BAD_REQUEST, "not_group_member", "That person is not in this group");
    }

    /**
     * 拉人进小群或频道。小群里谁都能拉（在职同事就行）。频道（默认频道也一样）只有能管它的人（{@link #canManageChannel}），
     * 只能拉团队里的人（不然 400 not_team_member，进团队在管理后台）。
     * 别的标准频道（页面上已经建不出来）本来就是团队全员，不能单独加人。
     */
    @Transactional
    Conversation addMembers(UUID conversationId, UUID userId, Collection<UUID> userIds) {
        var row = requireMember(conversationId, userId);
        if ("dm".equals(row.type()) || row.isSelf()) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_add_to_dm",
                "Open a group with these people instead");
        }
        var wanted = new LinkedHashSet<>(userIds);
        requireActiveColleagues(userId, wanted);
        if (row.isGroup()) {
            requireGroupEditor(row, userId);
            var current = conversations.memberIds(conversationId);
            if (current.size() + wanted.stream().filter(id -> !current.contains(id)).count() > MAX_GROUP_MEMBERS) {
                throw new ApiException(HttpStatus.CONFLICT, "group_full", "A group has at most 200 people");
            }
        }
        if (row.isWorkgroup()) {
            return addToWorkgroup(row, userId, wanted);
        }
        if (row.isTopic()) {
            throw topicMembers();
        }
        if (row.isChannel()) {
            if (!row.isDefault()) {
                requireStandardUntouched(row);
            }
            requireChannelManager(row, userId);
            requireTeamMembers(row.teamId(), wanted);
        }
        var added = wanted.stream()
            .filter(member -> conversations.addMember(conversationId, row.teamId(), member))
            .toList();
        if (!added.isEmpty()) {
            conversations.clearMemberKey(conversationId);
            announceAdded(conversationId, added);
            announceMembers(conversationId, added);
            if (row.isGroup()) {
                events.publishEvent(new GroupLine(conversationId, userId, SystemEvent.groupMembersAdded(added)));
            }
            if (row.isChannel()) {
                topicsJoined(conversationId, row.teamId(), added);
                // 拉进来的是负责人、建频道的人又已经走了：他也能管，进所有工作组
                managersJoinWorkgroups(conversationId);
            }
        }
        return get(conversationId, userId);
    }

    /**
     * 把人移出频道（能管这个频道的人才行），只移出这个频道（和它的话题），人还在团队里。私密频道里移的是自己就等于退出。
     * 默认频道也一样只移出频道（进团队时自动进来，之后可以在频道里再加回来），负责人不能在这里移自己；移出团队在管理后台的团队页。
     * 别的标准频道不能单独移人；小群见 {@link #removeFromGroup}。本来就不在里面的什么都不做。
     */
    @Transactional
    void removeMember(UUID conversationId, UUID userId, UUID targetId) {
        var row = requireMember(conversationId, userId);
        if (row.isGroup()) {
            removeFromGroup(conversationId, userId, targetId);
            return;
        }
        if (!row.isChannel()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_channel", "Only private channel members can be removed");
        }
        if (row.isWorkgroup()) {
            removeFromWorkgroup(row, userId, targetId);
            return;
        }
        if (row.isTopic()) {
            throw topicMembers();
        }
        if (row.isDefault()) {
            requireLeader(row.teamId(), userId);
            if (targetId.equals(userId)) {
                throw new ApiException(HttpStatus.CONFLICT, "cannot_leave", "You can't remove yourself from the default channel");
            }
        } else {
            requireStandardUntouched(row);
            requireChannelManager(row, userId);
        }
        // 等正在开的话题、工作组开完（开的时候锁着频道），不然移出的人会留在新话题里
        conversations.lock(conversationId);
        if (conversations.removeMember(conversationId, targetId)) {
            announceRemoved(conversationId, targetId);
            topicsLeft(conversationId, targetId);
            // 移走的是频道主：接手的负责人进工作组
            managersJoinWorkgroups(conversationId);
        }
    }

    /**
     * 删频道：消息、文件一起删，删了找不回来。默认频道删不了；标准频道要负责人，私密频道建立人也行。
     * 删之前通知频道里的人（conversation.removed，提交后才送出去），文件模块记下要删的文件。
     */
    @Transactional
    void deleteChannel(UUID conversationId, UUID userId) {
        var row = requireMember(conversationId, userId);
        if (!row.isChannel()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_channel", "Only channels can be deleted");
        }
        if (row.isDefault()) {
            throw new ApiException(HttpStatus.CONFLICT, "cannot_delete_default", "The default channel can't be deleted");
        }
        requireChannelManager(row, userId);
        // 频道下面的话题一起删（外键级联）：各自的文件、成员的页面也要处理
        for (var topicId : conversations.topicIds(conversationId)) {
            events.publishEvent(new ChannelEvents.ChannelDeleted(topicId, row.teamId()));
            var topicMembers = conversations.memberIds(topicId);
            if (!topicMembers.isEmpty()) {
                pusher.push(topicMembers, RealtimeEvent.of("conversation.removed", topicId, null, Map.of()));
            }
        }
        var members = conversations.memberIds(conversationId);
        events.publishEvent(new ChannelEvents.ChannelDeleted(conversationId, row.teamId()));
        pusher.push(members, RealtimeEvent.of("conversation.removed", conversationId, null, Map.of()));
        conversations.delete(conversationId);
    }

    /**
     * 转让频道主：把选人的频道交给频道里的另一个人管（改名字说明、加人移人、删频道都归他），自己变回普通成员。
     * 只有现在能管这个频道的人能转（403）。默认频道和老的标准频道归团队负责人，没有频道主（409 standard_channel）；
     * 话题、聊天不行（400 not_a_channel）。对方得是频道里的在职同事（400）。转给现在的频道主什么都不做。
     * 给频道所有成员推 conversation.changed（带新的 createdBy）。
     */
    @Transactional
    Conversation transferChannel(UUID conversationId, UUID userId, UUID targetId) {
        var found = requireMember(conversationId, userId);
        if (!found.isChannel() || found.isTopic()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_channel", "Only channels can be handed over");
        }
        if (found.isDefault()) {
            throw new ApiException(HttpStatus.CONFLICT, "standard_channel", "Team leaders manage this channel");
        }
        requireStandardUntouched(found);
        conversations.lock(conversationId);
        var row = requireMember(conversationId, userId);
        requireChannelManager(row, userId);
        if (targetId.equals(row.createdBy())) {
            return get(conversationId, userId);
        }
        var members = conversations.memberIds(conversationId);
        if (!members.contains(targetId)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_channel_member", "That person is not in this channel");
        }
        requireActiveColleagues(userId, List.of(targetId));
        conversations.setCreatedBy(conversationId, targetId);
        managersJoinWorkgroups(conversationId);
        var result = get(conversationId, userId);
        pusher.push(members, RealtimeEvent.of("conversation.changed", conversationId, null,
            ConversationDtos.ChannelChanged.of(result)));
        return result;
    }

    // ---- 团队事件（在团队模块的事务里同步执行） ----

    void createDefaultChannel(UUID teamId, UUID creatorId, String locale) {
        var name = locale != null && locale.startsWith("en") ? "General" : "综合";
        conversations.createChannel(teamId, name, null, false, true, creatorId);
    }

    /** 新成员（负责人也一样）自动进所有标准频道（含默认频道）；私密频道要有人拉。团队变了的推送团队模块先发过了（TeamChanged）。 */
    void memberJoined(UUID teamId, UUID userId, boolean leader) {
        // 默认频道（和它的话题）只自动放负责人，别的人由负责人在频道里拉；老的标准频道还是团队全员
        var skip = new java.util.HashSet<UUID>();
        if (!leader) {
            conversations.defaultChannel(teamId).ifPresent(general -> {
                skip.add(general);
                skip.addAll(conversations.topicIds(general));
            });
        }
        for (var channel : conversations.standardChannels(teamId)) {
            if (skip.contains(channel)) {
                continue;
            }
            if (conversations.addMember(channel, teamId, userId)) {
                announceAdded(channel, List.of(userId));
                announceMembers(channel, List.of(userId));
            }
        }
    }

    /** 团队信息变了（进人、出人、改名、角色变）：这些人的页面重新问一次团队列表。 */
    void teamChanged(UUID teamId, Collection<UUID> userIds) {
        if (!userIds.isEmpty()) {
            pusher.push(List.copyOf(userIds), RealtimeEvent.of("team.updated", null, null, Map.of("teamId", teamId)));
        }
        // 有人当了负责人：建频道的人已经走了的频道里，他也能管了，进那些频道的工作组
        for (var channelId : conversations.channelsWithWorkgroups(teamId)) {
            managersJoinWorkgroups(channelId);
        }
    }

    /**
     * 被移出团队：退出这个团队的所有频道（含私有频道）。聊天（私聊、小群）不属于团队，不受影响
     * （removeFromTeam 只删带团队 id 的成员行，也就是频道的）。他在频道里发过的消息留着。
     */
    void memberRemoved(UUID teamId, UUID userId) {
        conversations.lockChannelsOf(teamId, userId);
        var left = conversations.removeFromTeam(teamId, userId);
        for (var conversationId : left) {
            announceRemoved(conversationId, userId);
        }
        // 他是哪个频道的频道主：接手的负责人进那个频道的工作组
        for (var conversationId : left) {
            managersJoinWorkgroups(conversationId);
        }
        pusher.push(List.of(userId), RealtimeEvent.of("team.removed", null, null, Map.of("teamId", teamId)));
    }

    /**
     * 团队马上被删：每个频道的成员收到 conversation.removed，团队的所有成员收到 team.removed。
     * 在频道还没删的时候发（要查成员），推送本身是提交后才送出去的。
     */
    void teamDeleted(UUID teamId, Collection<UUID> teamMemberIds) {
        for (var conversationId : conversations.channelIds(teamId)) {
            var members = conversations.memberIds(conversationId);
            if (!members.isEmpty()) {
                pusher.push(members, RealtimeEvent.of("conversation.removed", conversationId, null, Map.of()));
            }
        }
        if (!teamMemberIds.isEmpty()) {
            pusher.push(List.copyOf(teamMemberIds),
                RealtimeEvent.of("team.removed", null, null, Map.of("teamId", teamId)));
        }
    }

    // ---- 权限 ----

    /**
     * 会话成员才能看；不存在返回 404。存在但不是成员：聊天、私密频道返回 404（当它不存在），
     * 标准频道：团队成员只是还没进来 403，团队外的人 404。
     */
    ConversationRow requireMember(UUID conversationId, UUID userId) {
        var row = conversations.find(conversationId, userId).orElseThrow(ConversationService::notFound);
        if (!row.member()) {
            var inTeam = row.isChannel() && !row.isPrivate() && teams.roleOf(row.teamId(), userId).isPresent();
            throw inTeam ? notMember() : notFound();
        }
        return row;
    }

    /**
     * 能不能管这个频道（改名字说明、删除；私密频道还有加人、移人）。调用前要已经确认他是频道成员。
     * <ul>
     *   <li>默认频道和老的标准频道（团队全员）：团队负责人（含在团队里的公司管理员）。</li>
     *   <li>选人的频道：只有建它的人，别的负责人被拉进来也只是普通成员（一个负责人能开别的负责人管不了的频道）。
     *       建的人已经不在这个频道里（退出了、被移出团队），没人能管了：频道里的负责人接手。</li>
     * </ul>
     */
    boolean canManageChannel(ConversationRow row, UUID userId) {
        if (row.isWorkgroup()) {
            // 工作组只归频道主（能管所属频道的人）：开它的人转让了频道以后就是普通成员
            return conversations.find(row.parentId(), userId)
                .filter(ConversationRow::member).map(parent -> canManageChannel(parent, userId)).orElse(false);
        }
        if (row.isTopic()) {
            // 话题：开它的人，或者能管所属频道的人。子话题：开它的人，或者能管上一级的话题、工作组的人
            return userId.equals(row.createdBy()) || conversations.find(row.parentId(), userId)
                .filter(ConversationRow::member).map(parent -> canManageChannel(parent, userId)).orElse(false);
        }
        if (row.isDefault() || !row.isPrivate()) {
            return isLeader(row.teamId(), userId);
        }
        if (userId.equals(row.createdBy())) {
            return true;
        }
        var creatorGone = row.createdBy() == null || !conversations.isMember(row.id(), row.createdBy());
        return creatorGone && isLeader(row.teamId(), userId);
    }

    void requireChannelManager(ConversationRow row, UUID userId) {
        if (!canManageChannel(row, userId)) {
            throw ApiException.forbidden();
        }
    }

    /** 标准频道是团队全员，不能单独加人、移人（要加人就加进团队）。 */
    private static void requireStandardUntouched(ConversationRow row) {
        if (!row.isPrivate()) {
            throw new ApiException(HttpStatus.CONFLICT, "standard_channel",
                "Everyone in the team is in a standard channel");
        }
    }

    /** 1 对 1 私聊的对方账号停用了：不能再发消息、改消息、加表情（小群不受影响）。 */
    void requireRecipientActive(ConversationRow row, UUID userId) {
        if (!"dm".equals(row.type())) {
            return;
        }
        var others = conversations.memberIds(row.id()).stream().filter(id -> !id.equals(userId)).toList();
        if (!others.isEmpty() && !users.colleaguesAmong(userId, others).containsAll(others)) {
            throw new ApiException(HttpStatus.CONFLICT, "recipient_inactive", "The other person's account is off");
        }
    }

    /** 开聊天、拉人进小群：每个人都得是和 viewer 同公司的在职账号（不存在、停用、别的公司都不行，ADR-0025）。 */
    private void requireActiveColleagues(UUID viewer, Collection<UUID> userIds) {
        if (!users.colleaguesAmong(viewer, userIds).containsAll(userIds)) {
            throw ApiException.invalidField("userIds", "invalid", "Everyone must be an active colleague");
        }
    }

    /**
     * 是不是这个团队的「负责人」：团队角色 admin，或者自己也在这个团队里的公司管理员。
     * 建频道、改频道设置、在公告模式的频道里发消息都看这个。不在团队里 404。
     */
    boolean isLeader(UUID teamId, UUID userId) {
        return requireTeamRole(teamId, userId) == Role.ADMIN || users.isAdmin(userId);
    }

    /** 公告模式（post_policy = leaders）的频道里只有负责人能发消息、发起会议；别的会话里成员都能。 */
    boolean canPost(ConversationRow conversation, UUID userId) {
        if (conversation.isTopic()) {
            // 话题和工作组不跟频道的公告模式（公告模式只管频道本身那一页：老板在频道里发公告，
            // 大家在话题、工作组里各自发，2026-12-16 用户定的）；关闭了的只有能管它的人能发
            var parent = conversations.find(conversation.parentId(), userId).orElse(null);
            if (parent == null) {
                return false;
            }
            // 上一级的话题、工作组关闭了，里面的子话题也只有能管上一级的人能发
            if (parent.isTopic() && parent.closed() && !canManageChannel(parent, userId)) {
                return false;
            }
            return !conversation.closed() || canManageChannel(conversation, userId);
        }
        // 公告模式：团队负责人和能管这个频道的人（选人频道的频道主）能发
        return !(conversation.isChannel() && "leaders".equals(conversation.postPolicy()))
            || isLeader(conversation.teamId(), userId) || canManageChannel(conversation, userId);
    }

    @Override
    public boolean canPost(UUID conversationId, UUID userId) {
        return conversations.find(conversationId, userId).filter(ConversationRow::member)
            .map(c -> canPost(c, userId)).orElse(false);
    }

    /** 不是负责人就 403（普通成员能看到频道，只是没有这个权限）。 */
    void requireLeader(UUID teamId, UUID userId) {
        if (!isLeader(teamId, userId)) {
            throw ApiException.forbidden();
        }
    }

    private Role requireTeamRole(UUID teamId, UUID userId) {
        return teams.roleOf(teamId, userId).orElseThrow(() ->
            new ApiException(HttpStatus.NOT_FOUND, "team_not_found", "Team not found"));
    }

    /** 频道、工作组里只能拉团队里的人（进团队只在管理后台的团队页），有不在团队的 400 not_team_member。 */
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

    // ---- 话题（频道下面的分支，V42） ----

    /**
     * 在频道下面开话题。要是频道成员（不然 404 / 403）；频道设成只有管理的人能开时，别人 403。
     * channelId 是话题或工作组时开的是子话题（ADR-0037）：话题里谁能开跟频道的设置，工作组里的人都能开；
     * 上一级关闭了只有能管它的人能开（403）。子话题下面不能再开（400 not_a_channel）。
     * 名字 1–64 个字，同一级里不能重名（409 topic_name_taken）；icon 是一个表情或空。
     * 上一级的成员都进来，各自收到 conversation.added。
     */
    @Transactional
    Conversation createTopic(UUID channelId, UUID userId, String name, String icon) {
        var channel = requireMember(channelId, userId);
        if (!channel.isChannel() || channel.isSubtopic()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_channel", "Topics live in channels");
        }
        // 开着的时候锁住上一级：同时有人被移出，名单不会是旧的
        conversations.lock(channelId);
        if (!conversations.isMember(channelId, userId)) {
            throw notFound();
        }
        if (channel.isTopic() && channel.closed() && !canManageChannel(channel, userId)) {
            throw ApiException.forbidden();
        }
        if (!channel.isWorkgroup()) {
            var top = channel.isTopic() ? requireMember(channel.parentId(), userId) : channel;
            if ("managers".equals(top.topicPolicy()) && !canManageChannel(top, userId)) {
                throw ApiException.forbidden();
            }
        }
        var id = insertTopic(channel, name, icon, userId, false);
        var members = conversations.memberIds(channelId);
        members.forEach(member -> conversations.addMember(id, channel.teamId(), member));
        announceAdded(id, members);
        return get(id, userId);
    }

    /** 查名字、图标，在频道下面插一行话题或工作组；重名 409 topic_name_taken（话题和工作组一起算）。 */
    private UUID insertTopic(ConversationRow channel, String name, String icon, UUID userId, boolean workgroup) {
        var cleanName = name == null ? "" : name.strip();
        if (cleanName.isEmpty()) {
            throw ApiException.invalidField("name", "required", "A topic needs a name");
        }
        if (cleanName.length() > ChannelSettings.MAX_NAME) {
            throw ApiException.invalidField("name", "length", "Names are at most 64 characters");
        }
        var cleanIcon = icon == null || icon.isBlank() ? null : icon;
        if (cleanIcon != null && !ReactionEmoji.isValid(cleanIcon)) {
            throw ApiException.invalidField("icon", "invalid", "The icon must be one emoji");
        }
        try {
            return conversations.createTopic(channel, cleanName, cleanIcon, userId, workgroup);
        } catch (DuplicateKeyException e) {
            throw topicNameTaken();
        }
    }

    // ---- 工作组（频道下面单独选人的分支，V62，ADR-0035） ----

    /**
     * 在选人的频道里开工作组。要是频道成员（不然 404）、能管这个频道（频道主，不然 403）。
     * 默认频道和老的标准频道归所有负责人管，没有一个「频道主」，不能开（409 standard_channel）；话题下面不能开（400 not_a_channel）。
     * memberIds 得是这个团队里的人（400 not_team_member），不在频道里也行：他只看得到这个工作组，看不到频道。开的人和别的能管这个频道的人（建的人不在了由负责人接手时）都进来。
     */
    @Transactional
    Conversation createWorkgroup(UUID channelId, UUID userId, String name, String icon, Collection<UUID> memberIds) {
        var channel = requireMember(channelId, userId);
        if (!channel.isChannel() || channel.isTopic()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "not_a_channel", "Workgroups live in channels");
        }
        if (channel.isDefault() || !channel.isPrivate()) {
            throw new ApiException(HttpStatus.CONFLICT, "standard_channel",
                "Workgroups can only be opened in channels with picked members");
        }
        requireChannelManager(channel, userId);
        conversations.lock(channelId);
        var wanted = new LinkedHashSet<UUID>(memberIds);
        wanted.remove(userId);
        requireTeamMembers(channel.teamId(), wanted);
        requireActiveColleagues(userId, wanted);
        var id = insertTopic(channel, name, icon, userId, true);
        var everyone = new LinkedHashSet<UUID>();
        everyone.add(userId);
        everyone.addAll(channelManagers(channelId));
        everyone.addAll(wanted);
        everyone.forEach(member -> conversations.addMember(id, channel.teamId(), member));
        announceAdded(id, everyone);
        return get(id, userId);
    }

    /** 拉人进工作组：只有频道主（403），团队里的人都能拉（不在团队 400 not_team_member），不用先进频道。 */
    private Conversation addToWorkgroup(ConversationRow row, UUID userId, Collection<UUID> wanted) {
        requireChannelManager(row, userId);
        conversations.lock(row.id());
        requireTeamMembers(row.teamId(), wanted);
        var added = wanted.stream()
            .filter(member -> conversations.addMember(row.id(), row.teamId(), member))
            .toList();
        if (!added.isEmpty()) {
            announceAdded(row.id(), added);
            announceMembers(row.id(), added);
            topicsJoined(row.id(), row.teamId(), added);
        }
        return get(row.id(), userId);
    }

    /** 把人移出工作组：只有频道主（403）；频道主自己移不掉（409 is_owner），他得看得到每个工作组。 */
    private void removeFromWorkgroup(ConversationRow row, UUID userId, UUID targetId) {
        requireChannelManager(row, userId);
        if (channelManagers(row.parentId()).contains(targetId)) {
            throw new ApiException(HttpStatus.CONFLICT, "is_owner", "The channel owner is in every workgroup");
        }
        conversations.lock(row.id());
        if (conversations.removeMember(row.id(), targetId)) {
            announceRemoved(row.id(), targetId);
            topicsLeft(row.id(), targetId);
        }
    }

    /** 频道里现在能管它的人（选人的频道一般就是频道主一个；建的人不在了，是频道里的负责人）。 */
    private List<UUID> channelManagers(UUID channelId) {
        var members = conversations.memberIds(channelId);
        if (members.isEmpty()) {
            return List.of();
        }
        // 频道本身的信息谁来看都一样，查一次
        var row = conversations.find(channelId, members.get(0)).orElse(null);
        if (row == null) {
            return List.of();
        }
        if (row.isPrivate() && !row.isDefault() && row.createdBy() != null && members.contains(row.createdBy())) {
            return List.of(row.createdBy());
        }
        return members.stream().filter(member -> canManageChannel(row, member)).toList();
    }

    /**
     * 频道主换了人（转让、建的人走了由负责人接手）：现在能管这个频道的人进它所有的工作组，看得到以前的消息。
     * 原来的频道主留在里面，变成普通成员。没有工作组的频道什么都不做。
     */
    private void managersJoinWorkgroups(UUID channelId) {
        var workgroups = conversations.workgroupIds(channelId);
        if (workgroups.isEmpty()) {
            return;
        }
        conversations.lockTopics(channelId);
        var managers = channelManagers(channelId);
        for (var workgroupId : workgroups) {
            var teamId = conversations.teamOf(workgroupId).orElse(null);
            var added = managers.stream().filter(user -> conversations.addMember(workgroupId, teamId, user)).toList();
            if (!added.isEmpty()) {
                announceAdded(workgroupId, added);
                announceMembers(workgroupId, added);
                topicsJoined(workgroupId, teamId, added);
            }
        }
    }

    /**
     * 有人进了频道：也进它的所有话题和话题里的子话题（工作组不自动进，由频道主拉）。
     * channelId 是工作组时：进它的子话题。
     */
    private void topicsJoined(UUID channelId, UUID teamId, Collection<UUID> userIds) {
        conversations.lockTopics(channelId);
        for (var topicId : conversations.plainTopicIds(channelId)) {
            var added = userIds.stream().filter(user -> conversations.addMember(topicId, teamId, user)).toList();
            if (!added.isEmpty()) {
                announceAdded(topicId, added);
                announceMembers(topicId, added);
            }
        }
    }

    /** 有人离开了频道（或工作组）：也离开下面所有的话题、工作组和子话题。 */
    private void topicsLeft(UUID channelId, UUID userId) {
        conversations.lockTopics(channelId);
        for (var topicId : conversations.topicIds(channelId)) {
            if (conversations.removeMember(topicId, userId)) {
                announceRemoved(topicId, userId);
            }
        }
    }

    private static ApiException topicMembers() {
        return new ApiException(HttpStatus.BAD_REQUEST, "topic_members",
            "Everyone in the channel is in its topics; add or remove people in the channel");
    }

    static ApiException topicNameTaken() {
        return new ApiException(HttpStatus.CONFLICT, "topic_name_taken", "This channel has a topic with this name");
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

    /** 单个会话的接口带上置顶消息；会话列表不带（一次要查很多会话，横幅只在打开会话时才用）。 */
    private Conversation dto(ConversationRow row) {
        return Conversation.of(row, conversations.memberIds(row.id())).withPins(pinnedMessages(row.id()));
    }

    static final int EXCERPT_MAX = 100;

    /** 这个会话现在置顶的消息（最多 3 条，最新置顶的在前）。 */
    List<PinnedMessage> pinnedMessages(UUID conversationId) {
        var rows = conversations.pins(conversationId);
        if (rows.isEmpty()) {
            return List.of();
        }
        var files = attachments.forMessages(rows.stream().map(ConversationRepository.PinRow::messageId).toList());
        return rows.stream().map(r -> {
            var text = InlineImages.plain(r.body()).strip().replaceAll("\\s+", " ");
            if (r.sticker()) {
                text = r.stickerEmoji() == null ? "" : r.stickerEmoji();
            } else if (text.isEmpty()) {
                var list = files.get(r.messageId());
                text = list == null || list.isEmpty() ? "" : list.getFirst().fileName();
            }
            if (text.codePointCount(0, text.length()) > EXCERPT_MAX) {
                // 按码点切，不把表情（两个 char）从中间劈开
                text = text.substring(0, text.offsetByCodePoints(0, EXCERPT_MAX)) + "…";
            }
            return new PinnedMessage(r.messageId(), r.seq(), r.senderId(), text, r.createdAt(), r.pinnedBy(),
                r.sticker());
        }).toList();
    }

    private List<Conversation> withMembers(List<ConversationRow> rows) {
        var members = conversations.memberIds(rows.stream().map(ConversationRow::id).toList());
        return rows.stream().map(row -> Conversation.of(row, members.get(row.id()))).toList();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
