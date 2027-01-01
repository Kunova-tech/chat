package app.chat.conversation.internal;

import app.chat.conversation.internal.ConversationDtos.AddMembersRequest;
import app.chat.conversation.internal.ConversationDtos.ChannelSettings;
import app.chat.conversation.internal.ConversationDtos.Conversation;
import app.chat.conversation.internal.ConversationDtos.CreateChannelRequest;
import app.chat.conversation.internal.ConversationDtos.DirectRequest;
import app.chat.conversation.internal.ConversationDtos.EditRequest;
import app.chat.conversation.internal.ConversationDtos.ForwardRequest;
import app.chat.conversation.internal.ConversationDtos.ForwardResult;
import app.chat.conversation.internal.ConversationDtos.Message;
import app.chat.conversation.internal.ConversationDtos.MessagePage;
import app.chat.conversation.internal.ConversationDtos.NotifyRequest;
import app.chat.conversation.internal.ConversationDtos.PinRequest;
import app.chat.conversation.internal.ConversationDtos.ReactionRequest;
import app.chat.conversation.internal.ConversationDtos.ReadRequest;
import app.chat.conversation.internal.ConversationDtos.RecentOrderRequest;
import app.chat.conversation.internal.ConversationDtos.RenameRequest;
import app.chat.conversation.internal.ConversationDtos.SendRequest;
import app.chat.conversation.internal.ConversationDtos.UnreadRequest;
import app.chat.shared.security.CurrentUser;
import app.chat.shared.tally.SharedTally;
import app.chat.shared.web.ApiException;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ConversationController {

    private final ConversationService conversations;
    private final MessageService messages;

    ConversationController(ConversationService conversations, MessageService messages) {
        this.conversations = conversations;
        this.messages = messages;
    }

    @GetMapping("/api/teams/{teamId}/conversations")
    List<Conversation> list(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        return conversations.list(teamId, user.id());
    }

    @GetMapping("/api/teams/{teamId}/channels")
    List<Conversation> joinable(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        return conversations.joinable(teamId, user.id());
    }

    @PostMapping("/api/teams/{teamId}/channels")
    @ResponseStatus(HttpStatus.CREATED)
    Conversation createChannel(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                               @Valid @RequestBody CreateChannelRequest body) {
        return conversations.createChannel(teamId, user.id(), body.name(), body.topic(),
            Boolean.TRUE.equals(body.isPrivate()), body.memberIds(), body.icon());
    }

    /** 删频道（连消息、文件一起），默认频道删不了。 */
    @DeleteMapping("/api/conversations/{conversationId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void deleteChannel(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId) {
        conversations.deleteChannel(conversationId, user.id());
    }

    /** 把人移出私密频道。 */
    @DeleteMapping("/api/conversations/{conversationId}/members/{userId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void removeMember(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                      @PathVariable UUID userId) {
        conversations.removeMember(conversationId, user.id(), userId);
    }

    /** 我所在的私聊和小群（整个公司的聊天，不分团队）。 */
    @GetMapping("/api/chats")
    List<Conversation> chats(@AuthenticationPrincipal CurrentUser user) {
        return conversations.listChats(user.id());
    }

    /** 打开私聊或小群：新建返回 201，同一组人已经有就返回 200。 */
    @PostMapping("/api/chats")
    ResponseEntity<Conversation> openChat(@AuthenticationPrincipal CurrentUser user,
                                          @Valid @RequestBody DirectRequest body) {
        var result = conversations.openChat(user.id(), body.userIds());
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
            .body(result.conversation());
    }

    /** 打开「我的笔记」（跟自己聊天，每人一个）：新建返回 201，已经有就返回 200。 */
    @PostMapping("/api/chats/self")
    ResponseEntity<Conversation> openSelf(@AuthenticationPrincipal CurrentUser user) {
        var result = conversations.openSelf(user.id());
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
            .body(result.conversation());
    }

    /** 新建有名字的群组：总是新建（同样的人也能建多个），201。 */
    @PostMapping("/api/chats/groups")
    @ResponseStatus(HttpStatus.CREATED)
    Conversation createGroup(@AuthenticationPrincipal CurrentUser user,
                             @Valid @RequestBody ConversationDtos.CreateGroupRequest body) {
        return conversations.createGroup(user.id(), body.name(), body.userIds());
    }

    /** 设群管理员（只有群主）。 */
    @PutMapping("/api/chats/{conversationId}/admins/{userId}")
    Conversation addGroupAdmin(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                               @PathVariable UUID userId) {
        return conversations.setGroupAdmin(conversationId, user.id(), userId, true);
    }

    /** 取消群管理员（只有群主）。 */
    @DeleteMapping("/api/chats/{conversationId}/admins/{userId}")
    Conversation removeGroupAdmin(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                                  @PathVariable UUID userId) {
        return conversations.setGroupAdmin(conversationId, user.id(), userId, false);
    }

    /** 转让群主（只有群主），原群主变成管理员。 */
    @PutMapping("/api/chats/{conversationId}/owner")
    Conversation transferOwner(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                               @Valid @RequestBody ConversationDtos.OwnerRequest body) {
        return conversations.transferOwner(conversationId, user.id(), body.userId());
    }

    /** 改群设置：锁定「只有群主和管理员能改群名、图标、拉人」（群主和管理员）。 */
    @PatchMapping("/api/chats/{conversationId}")
    Conversation updateGroup(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                             @Valid @RequestBody ConversationDtos.GroupSettingsRequest body) {
        return conversations.setManagePolicy(conversationId, user.id(), body.managePolicy());
    }

    /** 解散群（只有群主）：消息、文件一起删。 */
    @DeleteMapping("/api/chats/{conversationId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void dissolveGroup(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId) {
        conversations.dissolveGroup(conversationId, user.id());
    }

    /** 小群里任何成员都能改名；名字为空就是清除。 */
    @PutMapping("/api/chats/{conversationId}/name")
    Conversation renameChat(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                            @Valid @RequestBody RenameRequest body) {
        return messages.renameGroup(conversationId, user.id(), body.name());
    }

    @GetMapping("/api/conversations/{conversationId}")
    Conversation get(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId) {
        return conversations.get(conversationId, user.id());
    }

    /**
     * 改频道设置（名字、说明、公告模式），只改带了的字段。要分清 topic「没带」和「带了 null」，
     * 所以按原始 JSON 读，在 ChannelSettings.from 里检查。
     */
    @PatchMapping("/api/conversations/{conversationId}")
    Conversation updateChannel(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                               @RequestBody Map<String, Object> body) {
        return messages.updateChannel(conversationId, user.id(), ChannelSettings.from(body));
    }

    /** 转让频道主（现在管这个频道的人）：交给频道里的另一个人管，自己变回普通成员。 */
    @PutMapping("/api/conversations/{conversationId}/owner")
    Conversation transferChannel(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                                 @Valid @RequestBody ConversationDtos.OwnerRequest body) {
        return conversations.transferChannel(conversationId, user.id(), body.userId());
    }

    /** 在频道下面开话题（V42）：频道成员都能开，频道设成只有管理的人能开时别人 403 */
    @PostMapping("/api/conversations/{conversationId}/topics")
    @ResponseStatus(HttpStatus.CREATED)
    Conversation createTopic(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                             @Valid @RequestBody ConversationDtos.CreateTopicRequest body) {
        return conversations.createTopic(conversationId, user.id(), body.name(), body.icon());
    }

    /** 在选人的频道里开工作组（ADR-0035）：只有频道主，成员单独选 */
    @PostMapping("/api/conversations/{conversationId}/workgroups")
    @ResponseStatus(HttpStatus.CREATED)
    Conversation createWorkgroup(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                                 @Valid @RequestBody ConversationDtos.CreateWorkgroupRequest body) {
        return conversations.createWorkgroup(conversationId, user.id(), body.name(), body.icon(),
            body.memberIds() == null ? List.of() : body.memberIds());
    }

    @PostMapping("/api/conversations/{conversationId}/join")
    Conversation join(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId) {
        return conversations.join(conversationId, user.id());
    }

    @PostMapping("/api/conversations/{conversationId}/leave")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void leave(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId) {
        conversations.leave(conversationId, user.id());
    }

    @PostMapping("/api/conversations/{conversationId}/members")
    Conversation addMembers(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                            @Valid @RequestBody AddMembersRequest body) {
        return conversations.addMembers(conversationId, user.id(), body.userIds());
    }

    @GetMapping("/api/conversations/{conversationId}/messages")
    MessagePage messages(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                         @RequestParam(required = false) Long before, @RequestParam(required = false) Long after,
                         @RequestParam(required = false) Integer limit) {
        return messages.list(conversationId, user.id(), before, after, limit);
    }

    /**
     * 会话里发过的网址（「链接」分页），新的在前（order=oldest 旧的在前）；翻页：before（旧的在前时是 after）填上一页的 nextSeq；
     * sender 只要这个人发的；给了 timeZone，第一页带上一共几个、每天几个、谁发过
     */
    @GetMapping("/api/conversations/{conversationId}/links")
    ConversationDtos.LinkPage links(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                                    @RequestParam(required = false) Long before,
                                    @RequestParam(required = false) Integer limit,
                                    @RequestParam(required = false) Long after,
                                    @RequestParam(defaultValue = "newest") String order,
                                    @RequestParam(required = false) UUID sender,
                                    @RequestParam(required = false) String timeZone) {
        if (!order.equals("newest") && !order.equals("oldest")) {
            throw ApiException.invalidField("order", "invalid", "order must be newest or oldest");
        }
        boolean oldestFirst = order.equals("oldest");
        return messages.links(conversationId, user.id(),
            new MessageRepository.LinkQuery(sender, oldestFirst, oldestFirst ? after : before), limit,
            SharedTally.zone(timeZone));
    }

    @PostMapping("/api/conversations/{conversationId}/messages")
    ResponseEntity<Message> send(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                                 @Valid @RequestBody SendRequest body) {
        var result = messages.send(conversationId, user.id(), body.clientMsgId(), body.body(), body.replyToId(),
            body.mentionIds(), Boolean.TRUE.equals(body.mentionsAll()),
            body.attachmentIds() == null ? List.of() : body.attachmentIds(), body.stickerId(),
            !Boolean.FALSE.equals(body.linkPreview()), body.fileQuote(), body.workCard(),
            Boolean.TRUE.equals(body.keepOriginals()));
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK).body(result.message());
    }

    @PutMapping("/api/conversations/{conversationId}/pin")
    Conversation pin(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                     @Valid @RequestBody PinRequest body) {
        return conversations.pin(conversationId, user.id(), body.pinned(), body.afterId());
    }

    @PutMapping("/api/chats/recent-order")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void setRecentOrder(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody RecentOrderRequest body) {
        conversations.setRecentOrder(user.id(), body.ids());
    }

    @DeleteMapping("/api/chats/recent-order")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void clearRecentOrder(@AuthenticationPrincipal CurrentUser user) {
        conversations.clearRecentOrder(user.id());
    }

    @PutMapping("/api/conversations/{channelId}/topic-order")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void setTopicOrder(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID channelId,
                       @Valid @RequestBody RecentOrderRequest body) {
        conversations.setTopicOrder(user.id(), channelId, body.ids());
    }

    @PutMapping("/api/teams/{teamId}/channel-order")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void setChannelOrder(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId,
                         @Valid @RequestBody RecentOrderRequest body) {
        conversations.setChannelOrder(user.id(), teamId, body.ids());
    }

    @DeleteMapping("/api/teams/{teamId}/channel-order")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void clearChannelOrder(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID teamId) {
        conversations.clearChannelOrder(user.id(), teamId);
    }

    @PutMapping("/api/conversations/{conversationId}/notifications")
    Conversation notifications(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                               @Valid @RequestBody NotifyRequest body) {
        return conversations.setNotifyLevel(conversationId, user.id(), body.level());
    }

    @PatchMapping("/api/messages/{messageId}")
    Message edit(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID messageId,
                 @Valid @RequestBody EditRequest body) {
        return messages.edit(messageId, user.id(), body.body(), body.mentionIds(),
            Boolean.TRUE.equals(body.mentionsAll()));
    }

    @DeleteMapping("/api/messages/{messageId}")
    Message recall(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID messageId) {
        return messages.recall(messageId, user.id());
    }

    @GetMapping("/api/messages/{messageId}/edits")
    ConversationDtos.EditHistory edits(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID messageId) {
        return messages.history(messageId, user.id());
    }

    @GetMapping("/api/messages/{messageId}/reads")
    ConversationDtos.MessageReads messageReads(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID messageId) {
        return messages.reads(messageId, user.id());
    }

    @PostMapping("/api/messages/{messageId}/reactions")
    Message react(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID messageId,
                  @Valid @RequestBody ReactionRequest body) {
        return messages.react(messageId, user.id(), body.emoji(), true);
    }

    @DeleteMapping("/api/messages/{messageId}/reactions")
    Message unreact(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID messageId,
                    @RequestParam String emoji) {
        return messages.react(messageId, user.id(), emoji, false);
    }

    /** 标为未读：我读到的位置退到这条消息之前 */
    @PostMapping("/api/conversations/{conversationId}/unread")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void unread(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                @Valid @RequestBody UnreadRequest body) {
        messages.markUnread(conversationId, user.id(), body.messageId());
    }

    @PostMapping("/api/messages/{messageId}/forward")
    ForwardResult forward(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID messageId,
                          @Valid @RequestBody ForwardRequest body) {
        return new ForwardResult(messages.forward(messageId, user.id(), body.conversationIds(), body.attachmentId(),
            body.batchId()));
    }

    @PutMapping("/api/messages/{messageId}/pin")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void pinMessage(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID messageId) {
        messages.setPinned(messageId, user.id(), true);
    }

    @DeleteMapping("/api/messages/{messageId}/pin")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void unpinMessage(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID messageId) {
        messages.setPinned(messageId, user.id(), false);
    }

    /** 私聊、小群里其他人读到哪（已读回执）。 */
    @GetMapping("/api/conversations/{conversationId}/reads")
    ConversationDtos.ReadsResponse reads(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId) {
        return conversations.reads(conversationId, user.id());
    }

    /** 「正在输入」：打字时每 3 秒左右报一次，发出去或清空时报一次 typing=false。不存库 */
    @PostMapping("/api/conversations/{conversationId}/typing")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void typing(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
                @RequestBody(required = false) ConversationDtos.TypingRequest body) {
        conversations.typing(conversationId, user.id(), body == null || body.typing() == null || body.typing());
    }

    @PostMapping("/api/conversations/{conversationId}/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void read(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID conversationId,
              @Valid @RequestBody ReadRequest body) {
        conversations.markRead(conversationId, user.id(), body.seq(), Boolean.TRUE.equals(body.late()));
    }
}
