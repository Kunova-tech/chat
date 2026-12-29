package app.chat.conversation.internal;

import app.chat.conversation.ConversationAccess;
import app.chat.conversation.ConversationAccess.ConversationBrief;
import app.chat.conversation.UnreadTotals;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class ConversationRepository implements ConversationAccess, UnreadTotals {

    /** 一个会话，以某个人的视角：lastReadSeq 和 unreadCount 是他的（不是成员时为 0）。 */
    record ConversationRow(UUID id, UUID teamId, String type, String name, String topic, boolean isPrivate,
                           boolean isDefault, long lastSeq, Instant lastMessageAt, boolean member,
                           long lastReadSeq, boolean readHidden, long unreadCount, long mentionCount, boolean pinned, Double pinPosition,
                           String notifyLevel, String postPolicy, Double recentPosition, String iconKey,
                           UUID createdBy, long clearedSeq, UUID ownerId, List<UUID> adminIds, String managePolicy,
                           UUID parentId, String topicIcon, boolean closed, String topicPolicy, String parentName,
                           boolean workgroup, UUID channelId, String channelName, boolean parentWorkgroup,
                           LastMessageRow lastMessage) {

        /** 频道和频道的话题都算 channel */
        boolean isChannel() {
            return "channel".equals(type);
        }

        /** 能不能 @全部：频道（话题、工作组也是）和小群能，私聊、我的笔记没有这回事 */
        boolean hasMentionAll() {
            return isChannel() || "group".equals(type);
        }

        /** 频道下面的话题（V42），工作组、子话题也算 */
        boolean isTopic() {
            return parentId != null;
        }

        /** 频道里的工作组（V62，ADR-0035）：也是频道下面的子会话，但成员由频道主单独选，不跟着频道 */
        boolean isWorkgroup() {
            return workgroup;
        }

        /** 话题或工作组里再开的子话题（ADR-0037）：上一级不是频道。成员跟着上一级 */
        boolean isSubtopic() {
            return isTopic() && !parentId.equals(channelId);
        }

        /** 通知、动态里显示的名字：话题带上所属频道「AIOS › 需求讨论」，子话题三段都写 */
        String fullName() {
            if (!isTopic() || parentName == null) {
                return name;
            }
            return (isSubtopic() && channelName != null ? channelName + " › " : "") + parentName + " › " + name;
        }

        boolean isGroup() {
            return "group".equals(type);
        }

        /** 「我的笔记」：跟自己聊天，只有自己一个成员（V53） */
        boolean isSelf() {
            return "self".equals(type);
        }

        /** 小群里能管人的：群主和群管理员 */
        boolean isGroupManager(UUID userId) {
            return userId.equals(ownerId) || adminIds.contains(userId);
        }
    }

    /**
     * 会话列表里每行下面那一句预览用的：这个人能看到的最后一条消息（不算自己删掉的、清空之前的）。
     * 不是成员、一条消息都没有时整个是 null
     */
    record LastMessageRow(long seq, UUID senderId, String body, boolean deleted, boolean system, boolean call,
                          boolean sticker, String stickerEmoji, String fileName, String systemType, String systemName,
                          Integer roundMs) {
    }

    // 未读数和 @ 数不算自己删掉的消息（只对自己删除，V39）；清空时读到的位置已经推到清空的地方，不用另算
    private static final String SELECT = """
        SELECT c.id, c.team_id, c.type, c.name, c.topic, c.is_private, c.is_default, c.last_seq, c.last_message_at,
               m.user_id IS NOT NULL AS member,
               coalesce(m.last_read_seq, 0) AS last_read_seq, m.hidden_read_from IS NOT NULL AS read_hidden,
               CASE WHEN m.user_id IS NULL THEN 0 ELSE (
                   SELECT count(*) FROM messages x
                   WHERE x.conversation_id = c.id AND x.seq > m.last_read_seq
                     AND x.sender_id <> m.user_id AND x.deleted_at IS NULL
                     AND x.system_event IS NULL
                     AND (x.unread_for IS NULL OR m.user_id = ANY (x.unread_for))
                     AND NOT EXISTS (SELECT 1 FROM message_hidden h
                                     WHERE h.user_id = m.user_id AND h.message_id = x.id)) END AS unread_count,
               CASE WHEN m.user_id IS NULL THEN 0 ELSE (
                   SELECT count(*) FROM messages x
                   WHERE x.conversation_id = c.id AND x.seq > m.last_read_seq
                     AND x.sender_id <> m.user_id AND x.deleted_at IS NULL AND x.system_event IS NULL
                     AND (x.mentions_all OR EXISTS (
                         SELECT 1 FROM mentions n WHERE n.message_id = x.id AND n.user_id = m.user_id))
                     AND NOT EXISTS (SELECT 1 FROM message_hidden h
                                     WHERE h.user_id = m.user_id AND h.message_id = x.id)) END
                   AS mention_count,
               coalesce(m.pinned, false) AS pinned, m.pin_position,
               coalesce(m.notify_level, 'all') AS notify_level, c.post_policy, m.recent_position, c.icon_key,
               c.created_by, coalesce(m.cleared_seq, 0) AS cleared_seq, c.owner_id, c.manage_policy,
               c.parent_id, c.topic_icon, c.closed, c.topic_policy, c.workgroup,
               p.name AS parent_name, coalesce(p.workgroup, false) AS parent_workgroup,
               coalesce(g.id, p.id) AS channel_id, coalesce(g.name, p.name) AS channel_name,
               ARRAY(SELECT a.user_id FROM conversation_members a
                     WHERE a.conversation_id = c.id AND a.group_admin ORDER BY a.joined_at) AS admin_ids,
               pv.id AS pv_id, pv.seq AS pv_seq, pv.sender_id AS pv_sender, left(pv.body, 400) AS pv_body,
               pv.deleted_at IS NOT NULL AS pv_deleted, pv.system_event IS NOT NULL AS pv_system, pv.system_event->>'type' AS pv_system_type,
               pv.system_event->>'name' AS pv_system_name,
               pv.call_info IS NOT NULL AS pv_call, pv.sticker IS NOT NULL AS pv_sticker,
               pv.sticker->>'emoji' AS pv_sticker_emoji,
               (SELECT f.file_name FROM attachments f WHERE f.message_id = pv.id
                ORDER BY f.position LIMIT 1) AS pv_file,
               (SELECT CASE WHEN f.round THEN coalesce(f.video_ms, 0) END FROM attachments f WHERE f.message_id = pv.id
                ORDER BY f.position LIMIT 1) AS pv_round_ms
        FROM conversations c
        LEFT JOIN conversations p ON p.id = c.parent_id
        LEFT JOIN conversations g ON g.id = p.parent_id
        LEFT JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = :user
        LEFT JOIN LATERAL (
            SELECT x.id, x.seq, x.sender_id, x.body, x.deleted_at, x.system_event, x.call_info, x.sticker
            FROM messages x
            WHERE m.user_id IS NOT NULL AND x.conversation_id = c.id AND x.seq > coalesce(m.cleared_seq, 0)
              AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.user_id = m.user_id AND h.message_id = x.id)
            ORDER BY x.seq DESC LIMIT 1) pv ON true
        """;

    private final JdbcClient jdbc;

    ConversationRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public boolean isMember(UUID conversationId, UUID userId) {
        return jdbc.sql("SELECT 1 FROM conversation_members WHERE conversation_id = :c AND user_id = :user")
            .param("c", conversationId).param("user", userId).query(Integer.class).optional().isPresent();
    }

    @Override
    public boolean isTeamMember(UUID conversationId, UUID userId) {
        return jdbc.sql("""
                SELECT 1 FROM conversations c JOIN team_members t ON t.team_id = c.team_id AND t.user_id = :user
                WHERE c.id = :c
                """)
            .param("c", conversationId).param("user", userId).query(Integer.class).optional().isPresent();
    }

    /** 团队的所有频道（含私有的、频道下面的话题）。 */
    List<UUID> channelIds(UUID teamId) {
        return jdbc.sql("SELECT id FROM conversations WHERE team_id = :team AND type = 'channel'")
            .param("team", teamId).query(UUID.class).list();
    }

    @Override
    public Optional<UUID> teamOf(UUID conversationId) {
        return jdbc.sql("SELECT team_id FROM conversations WHERE id = :c").param("c", conversationId)
            .query(UUID.class).optional();
    }

    @Override
    public Optional<String> typeOf(UUID conversationId) {
        return jdbc.sql("SELECT type FROM conversations WHERE id = :c").param("c", conversationId)
            .query(String.class).optional();
    }

    Optional<ConversationRow> find(UUID conversationId, UUID viewerId) {
        return jdbc.sql(SELECT + " WHERE c.id = :id")
            .param("id", conversationId).param("user", viewerId)
            .query(ConversationRepository::map).optional();
    }

    /** 我在这个团队里加入的所有会话，最近有消息的排前面。 */
    List<ConversationRow> listForMember(UUID teamId, UUID userId) {
        return jdbc.sql(SELECT + """
                 WHERE c.team_id = :team AND m.user_id IS NOT NULL
                 ORDER BY c.is_default DESC, coalesce(c.last_message_at, c.created_at) DESC
                """)
            .param("team", teamId).param("user", userId)
            .query(ConversationRepository::map).list();
    }

    /** 我所在的私聊和小群（不属于任何团队），最近有消息的排前面。自己删掉、之后还没新消息的私聊不在里面（V52）。 */
    List<ConversationRow> listChats(UUID userId) {
        return jdbc.sql(SELECT + """
                 WHERE c.team_id IS NULL AND m.user_id IS NOT NULL
                   AND NOT (m.list_hidden AND c.last_seq <= m.cleared_seq)
                 ORDER BY coalesce(c.last_message_at, c.created_at) DESC
                """)
            .param("user", userId)
            .query(ConversationRepository::map).list();
    }

    /** 还没加入的公开频道。 */
    List<ConversationRow> joinableChannels(UUID teamId, UUID userId) {
        return jdbc.sql(SELECT + """
                 WHERE c.team_id = :team AND c.type = 'channel' AND NOT c.is_private AND m.user_id IS NULL
                   AND c.parent_id IS NULL
                 ORDER BY lower(c.name)
                """)
            .param("team", teamId).param("user", userId)
            .query(ConversationRepository::map).list();
    }

    /** 团队的标准频道（不是私密的，默认频道也是）和它们的话题：团队全员都在里面。频道排在它的话题前面。 */
    List<UUID> standardChannels(UUID teamId) {
        return jdbc.sql("SELECT id FROM conversations WHERE team_id = :team AND type = 'channel' AND NOT is_private "
                + "ORDER BY parent_id IS NOT NULL, created_at, id")
            .param("team", teamId).query(UUID.class).list();
    }

    /** 删掉一个会话；消息、成员、附件记录、置顶等由外键一起删。 */
    void delete(UUID conversationId) {
        jdbc.sql("DELETE FROM conversations WHERE id = :c").param("c", conversationId).update();
    }

    Optional<UUID> defaultChannel(UUID teamId) {
        return jdbc.sql("SELECT id FROM conversations WHERE team_id = :team AND is_default")
            .param("team", teamId).query(UUID.class).optional();
    }

    /** 同样成员的私聊或小群（不属于团队，整个公司里只有一个）。 */
    Optional<UUID> findChatByMemberKey(String memberKey) {
        return jdbc.sql("SELECT id FROM conversations WHERE team_id IS NULL AND member_key = :key")
            .param("key", memberKey).query(UUID.class).optional();
    }

    /** 这些人里和 me 至少同在一个会话（任何类型）的 */
    java.util.Set<UUID> sharingAConversationWith(UUID me, Collection<UUID> userIds) {
        if (userIds.isEmpty()) {
            return java.util.Set.of();
        }
        return java.util.Set.copyOf(jdbc.sql("""
                SELECT DISTINCT other.user_id FROM conversation_members mine
                JOIN conversation_members other ON other.conversation_id = mine.conversation_id
                WHERE mine.user_id = :me AND other.user_id IN (:ids)
                """)
            .param("me", me).param("ids", userIds).query(UUID.class).list());
    }

    @Override
    public List<UUID> conversationIdsOf(UUID userId) {
        return jdbc.sql("SELECT conversation_id FROM conversation_members WHERE user_id = :user")
            .param("user", userId).query(UUID.class).list();
    }

    /** 条件和上面 SELECT 里的 unread_count 一样，只是把一个人所有会话（不算「不通知」的）加起来 */
    @Override
    public Map<UUID, Long> totals(Collection<UUID> userIds) {
        var result = new HashMap<UUID, Long>();
        if (userIds.isEmpty()) {
            return result;
        }
        jdbc.sql("""
                SELECT m.user_id, count(*) AS unread
                FROM conversation_members m
                JOIN messages x ON x.conversation_id = m.conversation_id AND x.seq > m.last_read_seq
                WHERE m.user_id IN (:users) AND coalesce(m.notify_level, 'all') <> 'none'
                  AND x.sender_id <> m.user_id AND x.deleted_at IS NULL AND x.system_event IS NULL
                  AND (x.unread_for IS NULL OR m.user_id = ANY (x.unread_for))
                  AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.user_id = m.user_id AND h.message_id = x.id)
                GROUP BY m.user_id
                """)
            .param("users", userIds)
            .query(rs -> {
                result.put(rs.getObject("user_id", UUID.class), rs.getLong("unread"));
            });
        return result;
    }

    @Override
    public Map<UUID, ConversationBrief> briefs(Collection<UUID> conversationIds) {
        var result = new HashMap<UUID, ConversationBrief>();
        if (conversationIds.isEmpty()) {
            return result;
        }
        // 话题的名字带上所属频道：「AIOS › 需求讨论」（子话题再多一段），搜索、动态、通知里一看就知道是哪个频道的分支
        jdbc.sql("""
                SELECT c.id, c.type, concat_ws(' › ', g.name, p.name, c.name) AS name,
                       c.team_id
                FROM conversations c LEFT JOIN conversations p ON p.id = c.parent_id
                LEFT JOIN conversations g ON g.id = p.parent_id
                WHERE c.id IN (:ids)
                """)
            .param("ids", conversationIds)
            .query(rs -> {
                var id = rs.getObject("id", UUID.class);
                result.put(id, new ConversationBrief(id, rs.getString("type"), rs.getString("name"),
                    rs.getObject("team_id", UUID.class)));
            });
        return result;
    }

    @Override
    public List<UUID> memberIds(UUID conversationId) {
        return jdbc.sql("SELECT user_id FROM conversation_members WHERE conversation_id = :c ORDER BY joined_at")
            .param("c", conversationId).query(UUID.class).list();
    }

    /** 别人看到的「读到哪」（user_id → 位置），按加入时间排。标为未读往回退的不算，见 moveReadBack；显示为离线时读的也不算，见 markRead。 */
    Map<UUID, Long> memberReads(UUID conversationId) {
        var result = new java.util.LinkedHashMap<UUID, Long>();
        jdbc.sql("""
                SELECT user_id, coalesce(hidden_read_from, greatest(last_read_seq, shown_read_seq)) FROM conversation_members
                WHERE conversation_id = :c ORDER BY joined_at
                """)
            .param("c", conversationId)
            .query(rs -> {
                result.put(rs.getObject(1, UUID.class), rs.getLong(2));
            });
        return result;
    }

    /**
     * 除 exceptId 以外，谁读到了第 seq 条、几点读的，按加入时间排。readAt 为空：这个功能上线前读的，不知道几点。
     * 时间是读到它（或更后面）的第一次。
     */
    List<ConversationDtos.MessageRead> messageReads(UUID conversationId, long seq, UUID exceptId) {
        return jdbc.sql("""
                SELECT m.user_id,
                       (SELECT r.read_at FROM read_marks r
                        WHERE r.conversation_id = m.conversation_id AND r.user_id = m.user_id AND r.seq >= :seq
                        ORDER BY r.seq LIMIT 1) AS read_at
                FROM conversation_members m
                WHERE m.conversation_id = :c AND m.user_id <> :except
                  AND coalesce(m.hidden_read_from, greatest(m.last_read_seq, m.shown_read_seq)) >= :seq
                ORDER BY m.joined_at
                """)
            .param("c", conversationId).param("seq", seq).param("except", exceptId)
            .query((rs, i) -> {
                var readAt = rs.getObject("read_at", OffsetDateTime.class);
                return new ConversationDtos.MessageRead(rs.getObject("user_id", UUID.class),
                    readAt == null ? null : readAt.toInstant());
            }).list();
    }

    /** 成员和他们对这个会话的通知设置（all / mentions / none），给浏览器推送用 */
    Map<UUID, String> notifyLevels(UUID conversationId) {
        var result = new java.util.LinkedHashMap<UUID, String>();
        jdbc.sql("SELECT user_id, notify_level FROM conversation_members WHERE conversation_id = :c ORDER BY joined_at")
            .param("c", conversationId)
            .query(rs -> {
                result.put(rs.getObject(1, UUID.class), rs.getString(2));
            });
        return result;
    }

    Map<UUID, List<UUID>> memberIds(Collection<UUID> conversationIds) {
        var result = new HashMap<UUID, List<UUID>>();
        if (conversationIds.isEmpty()) {
            return result;
        }
        jdbc.sql("""
                SELECT conversation_id, user_id FROM conversation_members
                WHERE conversation_id IN (:ids) ORDER BY joined_at
                """)
            .param("ids", conversationIds)
            .query(rs -> {
                result.computeIfAbsent(rs.getObject(1, UUID.class), k -> new java.util.ArrayList<>())
                    .add(rs.getObject(2, UUID.class));
            });
        return result;
    }

    UUID createChannel(UUID teamId, String name, String topic, boolean isPrivate, boolean isDefault, UUID createdBy) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO conversations (id, team_id, type, name, topic, is_private, is_default, created_by)
                VALUES (:id, :team, 'channel', :name, :topic, :private, :default, :user)
                """)
            .param("id", id).param("team", teamId).param("name", name).param("topic", topic)
            .param("private", isPrivate).param("default", isDefault).param("user", createdBy)
            .update();
        return id;
    }

    /**
     * 在频道下面开一个话题或工作组：同一个团队、私密与否和频道一样。
     * 同一个频道里重名（话题和话题、工作组和工作组，两种之间可以同名，V63）时抛 DuplicateKeyException。
     */
    UUID createTopic(ConversationRow channel, String name, String icon, UUID createdBy, boolean workgroup) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO conversations (id, team_id, type, name, is_private, created_by, parent_id, topic_icon, workgroup)
                VALUES (:id, :team, 'channel', :name, :private, :user, :parent, :icon, :workgroup)
                """)
            .param("id", id).param("team", channel.teamId()).param("name", name)
            .param("private", channel.isPrivate()).param("user", createdBy).param("parent", channel.id())
            .param("icon", icon).param("workgroup", workgroup)
            .update();
        return id;
    }

    /** 这个频道（或话题、工作组）下面的全部：话题、工作组和它们的子话题，按开的先后（上一级总在子话题前面）。 */
    List<UUID> topicIds(UUID channelId) {
        return jdbc.sql("""
                SELECT id FROM conversations
                WHERE parent_id = :c OR parent_id IN (SELECT id FROM conversations WHERE parent_id = :c)
                ORDER BY created_at, id
                """)
            .param("c", channelId).query(UUID.class).list();
    }

    /**
     * 成员跟着这个频道（或话题、工作组）走的那些：它的话题和话题里的子话题。
     * 不算工作组，也不算工作组里的子话题（那些跟着工作组，频道里别的人看不到）
     */
    List<UUID> plainTopicIds(UUID channelId) {
        return jdbc.sql("""
                SELECT id FROM conversations
                WHERE NOT workgroup AND (parent_id = :c
                    OR parent_id IN (SELECT id FROM conversations WHERE parent_id = :c AND NOT workgroup))
                ORDER BY created_at, id
                """)
            .param("c", channelId).query(UUID.class).list();
    }

    /**
     * 锁住这个会话直接下面的话题、工作组：进出成员时先锁，正在开的子话题（开的时候锁着上一级）
     * 不会照着旧名单把刚移出的人又放进去
     */
    void lockTopics(UUID parentId) {
        jdbc.sql("SELECT id FROM conversations WHERE parent_id = :c ORDER BY id FOR UPDATE")
            .param("c", parentId).query(UUID.class).list();
    }

    /** 这个频道下面的工作组 */
    List<UUID> workgroupIds(UUID channelId) {
        return jdbc.sql("SELECT id FROM conversations WHERE parent_id = :c AND workgroup ORDER BY created_at, id")
            .param("c", channelId).query(UUID.class).list();
    }

    /** 这个团队里有工作组的频道 */
    List<UUID> channelsWithWorkgroups(UUID teamId) {
        return jdbc.sql("SELECT DISTINCT parent_id FROM conversations WHERE team_id = :t AND workgroup")
            .param("t", teamId).query(UUID.class).list();
    }

    /** 不在这个频道、但在它的工作组里的人（ADR-0035：工作组能拉团队里的任何人） */
    List<UUID> onlyInWorkgroups(UUID channelId) {
        return jdbc.sql("""
                SELECT DISTINCT m.user_id FROM conversation_members m
                JOIN conversations w ON w.id = m.conversation_id
                WHERE w.parent_id = :c AND w.workgroup AND NOT EXISTS (
                    SELECT 1 FROM conversation_members x WHERE x.conversation_id = :c AND x.user_id = m.user_id)
                """)
            .param("c", channelId).query(UUID.class).list();
    }

    /** 这些会话里，是这个频道的话题、他也在里面的有哪些 */
    List<UUID> topicsOfChannelAmong(UUID userId, UUID channelId, List<UUID> ids) {
        return jdbc.sql("""
                SELECT m.conversation_id FROM conversation_members m
                JOIN conversations c ON c.id = m.conversation_id
                WHERE m.user_id = :user AND m.conversation_id = ANY (:ids) AND c.parent_id = :channel
                """)
            .param("user", userId).param("channel", channelId).param("ids", ids.toArray(UUID[]::new))
            .query(UUID.class).list();
    }

    /**
     * 他自己看这个频道的话题照这个顺序排（位置也存在 recent_position：话题不在「最近」和「频道」那两组里）：
     * 编成 1..n，这个频道别的话题的位置清空（排在最上面）。调用前要先确认 ids 都是这个频道里他在的话题
     */
    void setTopicOrder(UUID userId, UUID channelId, List<UUID> ids) {
        jdbc.sql("""
                UPDATE conversation_members m SET recent_position = o.position
                FROM (SELECT id, ordinality AS position FROM unnest(:ids::uuid[]) WITH ORDINALITY AS t(id, ordinality)) o
                WHERE m.user_id = :user AND m.conversation_id = o.id
                """)
            .param("user", userId).param("ids", ids.toArray(UUID[]::new)).update();
        jdbc.sql("""
                UPDATE conversation_members m SET recent_position = NULL
                FROM conversations c
                WHERE c.id = m.conversation_id AND c.parent_id = :channel
                  AND m.user_id = :user AND m.recent_position IS NOT NULL AND NOT (m.conversation_id = ANY (:ids))
                """)
            .param("user", userId).param("channel", channelId).param("ids", ids.toArray(UUID[]::new)).update();
    }

    void setTopicIcon(UUID topicId, String icon) {
        jdbc.sql("UPDATE conversations SET topic_icon = :icon, updated_at = now() WHERE id = :c")
            .param("c", topicId).param("icon", icon).update();
    }

    void setClosed(UUID topicId, boolean closed) {
        jdbc.sql("UPDATE conversations SET closed = :closed, updated_at = now() WHERE id = :c")
            .param("c", topicId).param("closed", closed).update();
    }

    /** 频道里谁能开话题：everyone 或 managers。 */
    void setTopicPolicy(UUID channelId, String policy) {
        jdbc.sql("UPDATE conversations SET topic_policy = :policy, updated_at = now() WHERE id = :c")
            .param("c", channelId).param("policy", policy).update();
    }

    /** 同样成员的私聊/小群已经存在时返回空（并发创建时由唯一索引兜底）。 */
    Optional<UUID> createChat(String type, String memberKey, UUID createdBy) {
        return jdbc.sql("""
                INSERT INTO conversations (id, type, member_key, created_by, owner_id)
                VALUES (:id, :type, :key, :user, CASE WHEN :type = 'group' THEN CAST(:user AS uuid) END)
                ON CONFLICT (member_key) WHERE team_id IS NULL AND member_key IS NOT NULL DO NOTHING
                RETURNING id
                """)
            .param("id", UUID.randomUUID()).param("type", type)
            .param("key", memberKey).param("user", createdBy)
            .query(UUID.class).optional();
    }

    /** 新建有名字的群组：不写 member_key，同样的人可以有好几个群。 */
    UUID createNamedGroup(String name, UUID createdBy) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO conversations (id, type, name, created_by, owner_id)
                VALUES (:id, 'group', :name, :user, :user)
                """)
            .param("id", id).param("name", name).param("user", createdBy)
            .update();
        return id;
    }

    /** 锁住会话这一行到事务结束（群主转让、踢人这些不能同时改）。 */
    void lock(UUID conversationId) {
        jdbc.sql("SELECT id FROM conversations WHERE id = :c FOR UPDATE")
            .param("c", conversationId).query(UUID.class).optional();
    }

    /** 换群主。 */
    void setOwner(UUID conversationId, UUID ownerId) {
        jdbc.sql("UPDATE conversations SET owner_id = :owner, updated_at = now() WHERE id = :c")
            .param("c", conversationId).param("owner", ownerId).update();
    }

    /** 换频道主（频道归谁管看 created_by）。 */
    void setCreatedBy(UUID conversationId, UUID userId) {
        jdbc.sql("UPDATE conversations SET created_by = :user, updated_at = now() WHERE id = :c")
            .param("c", conversationId).param("user", userId).update();
    }

    /** 设、取消群管理员；不是成员时什么都不改，返回 false。 */
    boolean setGroupAdmin(UUID conversationId, UUID userId, boolean admin) {
        return jdbc.sql("""
                UPDATE conversation_members SET group_admin = :admin
                WHERE conversation_id = :c AND user_id = :user AND group_admin <> :admin
                """)
            .param("c", conversationId).param("user", userId).param("admin", admin).update() == 1;
    }

    /** 谁能改群名、图标、拉人：everyone 或 admins。 */
    void setManagePolicy(UUID conversationId, String policy) {
        jdbc.sql("UPDATE conversations SET manage_policy = :policy, updated_at = now() WHERE id = :c")
            .param("c", conversationId).param("policy", policy).update();
    }

    /** 群主走了以后接手的候选人，按顺序：管理员在前，再按进群早晚。由调用方挑第一个在职的。 */
    List<UUID> ownerCandidates(UUID conversationId) {
        return jdbc.sql("""
                SELECT user_id FROM conversation_members WHERE conversation_id = :c
                ORDER BY group_admin DESC, joined_at, user_id
                """)
            .param("c", conversationId).query(UUID.class).list();
    }

    /** 小群成员变了以后，就不再是「这几个人的那个群」，打开同样成员的会话时会新建。 */
    void clearMemberKey(UUID conversationId) {
        jdbc.sql("UPDATE conversations SET member_key = NULL WHERE id = :c AND type = 'group'")
            .param("c", conversationId).update();
    }

    /** 小群或频道改名；小群的 name 为空表示清除（频道一定有名字，由调用方保证）。 */
    void setName(UUID conversationId, String name) {
        jdbc.sql("UPDATE conversations SET name = :name, updated_at = now() WHERE id = :c")
            .param("c", conversationId).param("name", name).update();
    }

    /** 换小群图标（null 是删掉），返回原来的文件名。先锁住这一行，同时换两次时旧文件一个都不漏。 */
    String replaceIconKey(UUID conversationId, String key) {
        var old = jdbc.sql("SELECT icon_key FROM conversations WHERE id = :c FOR UPDATE")
            .param("c", conversationId).query(String.class).optional().orElse(null);
        jdbc.sql("UPDATE conversations SET icon_key = :key, updated_at = now() WHERE id = :c")
            .param("c", conversationId).param("key", key).update();
        return old;
    }

    /** 小群、频道、话题现在的图标文件名；没有、或者是私聊是 null。 */
    String iconKey(UUID conversationId) {
        return jdbc.sql("SELECT icon_key FROM conversations WHERE id = :c AND type IN ('group', 'channel')")
            .param("c", conversationId).query(String.class).optional().orElse(null);
    }

    /** 这个团队所有频道、话题的图标文件名（删团队前用）。 */
    List<String> iconKeysOfTeam(UUID teamId) {
        return jdbc.sql("SELECT icon_key FROM conversations WHERE team_id = :t AND icon_key IS NOT NULL")
            .param("t", teamId).query(String.class).list();
    }

    /** 频道说明；null 表示清空。 */
    void setTopic(UUID conversationId, String topic) {
        jdbc.sql("UPDATE conversations SET topic = :topic, updated_at = now() WHERE id = :c")
            .param("c", conversationId).param("topic", topic).update();
    }

    /** 公告模式：everyone 或 leaders。 */
    void setPostPolicy(UUID conversationId, String postPolicy) {
        jdbc.sql("UPDATE conversations SET post_policy = :policy, updated_at = now() WHERE id = :c")
            .param("c", conversationId).param("policy", postPolicy).update();
    }

    /** 已经是成员时返回 false。聊天（私聊、小群）没有团队，teamId 为 null。 */
    boolean addMember(UUID conversationId, UUID teamId, UUID userId) {
        return jdbc.sql("""
                INSERT INTO conversation_members (conversation_id, user_id, team_id)
                VALUES (:c, :user, :team) ON CONFLICT DO NOTHING
                """)
            .param("c", conversationId).param("user", userId).param("team", teamId)
            .update() == 1;
    }

    boolean removeMember(UUID conversationId, UUID userId) {
        return jdbc.sql("DELETE FROM conversation_members WHERE conversation_id = :c AND user_id = :user")
            .param("c", conversationId).param("user", userId).update() == 1;
    }

    /**
     * 移出团队前先锁住他在的频道，和这个团队所有选人的频道、工作组（不在频道里也能被拉进工作组，可能正在拉）：
     * 等正在开的话题、正在拉的人弄完，不把他漏在里面。从上到下锁（频道、话题和工作组、子话题），和别处的顺序一样
     */
    void lockChannelsOf(UUID teamId, UUID userId) {
        jdbc.sql("""
                SELECT c.id FROM conversations c
                WHERE c.id IN (SELECT conversation_id FROM conversation_members WHERE team_id = :team AND user_id = :user)
                   OR (c.team_id = :team AND (c.workgroup OR (c.type = 'channel' AND c.is_private AND c.parent_id IS NULL)))
                ORDER BY c.parent_id IS NOT NULL,
                    EXISTS (SELECT 1 FROM conversations p WHERE p.id = c.parent_id AND p.parent_id IS NOT NULL), c.id
                FOR UPDATE OF c
                """)
            .param("team", teamId).param("user", userId).query(UUID.class).list();
    }

    /** 移出团队时，把他从这个团队的所有频道里删掉，返回这些频道的 ID（聊天的成员行没有团队 id，不会被碰）。 */
    List<UUID> removeFromTeam(UUID teamId, UUID userId) {
        return jdbc.sql("""
                DELETE FROM conversation_members WHERE team_id = :team AND user_id = :user
                RETURNING conversation_id
                """)
            .param("team", teamId).param("user", userId).query(UUID.class).list();
    }

    /** 取消置顶，位置一起清掉。 */
    boolean unpin(UUID conversationId, UUID userId) {
        return jdbc.sql("""
                UPDATE conversation_members SET pinned = false, pin_position = NULL
                WHERE conversation_id = :c AND user_id = :user AND (pinned OR pin_position IS NOT NULL)
                """)
            .param("c", conversationId).param("user", userId).update() == 1;
    }

    /** 置顶并放到这个位置；已经是这样就返回 false。 */
    boolean setPinPosition(UUID conversationId, UUID userId, double position) {
        return jdbc.sql("""
                UPDATE conversation_members SET pinned = true, pin_position = :position
                WHERE conversation_id = :c AND user_id = :user
                  AND (NOT pinned OR pin_position IS DISTINCT FROM :position)
                """)
            .param("c", conversationId).param("user", userId).param("position", position).update() == 1;
    }

    /** 这些会话里，他是成员的聊天（不是频道）有哪些。 */
    List<UUID> chatsAmong(UUID userId, List<UUID> ids) {
        return jdbc.sql("""
                SELECT m.conversation_id FROM conversation_members m
                JOIN conversations c ON c.id = m.conversation_id
                WHERE m.user_id = :user AND m.conversation_id = ANY (:ids) AND c.team_id IS NULL
                """)
            .param("user", userId).param("ids", ids.toArray(UUID[]::new)).query(UUID.class).list();
    }

    /** 这些会话里，他加入了的、属于这个团队的频道有哪些。 */
    List<UUID> channelsOfTeamAmong(UUID userId, UUID teamId, List<UUID> ids) {
        return jdbc.sql("""
                SELECT m.conversation_id FROM conversation_members m
                JOIN conversations c ON c.id = m.conversation_id
                WHERE m.user_id = :user AND m.conversation_id = ANY (:ids) AND c.team_id = :team AND c.parent_id IS NULL
                """)
            .param("user", userId).param("team", teamId).param("ids", ids.toArray(UUID[]::new))
            .query(UUID.class).list();
    }

    /** 这些会话里，他是成员的频道有哪些（拿来分辨「频道」和「不是成员」）。 */
    List<UUID> channelsAmong(UUID userId, List<UUID> ids) {
        return jdbc.sql("""
                SELECT m.conversation_id FROM conversation_members m
                JOIN conversations c ON c.id = m.conversation_id
                WHERE m.user_id = :user AND m.conversation_id = ANY (:ids) AND c.team_id IS NOT NULL
                """)
            .param("user", userId).param("ids", ids.toArray(UUID[]::new)).query(UUID.class).list();
    }

    /**
     * 下面那一组（聊天的「最近」，teamId 为 null；或者一个团队的「频道」）照这个顺序排：编成 1..n，列表里置顶的顺便取消置顶；
     * 他在同一组里别的会话的位置清空（排在最上面）。返回被取消置顶的会话。调用前要先确认 ids 都在这一组里。
     */
    List<UUID> setListOrder(UUID userId, UUID teamId, List<UUID> ids) {
        var unpinned = jdbc.sql("""
                UPDATE conversation_members SET pinned = false, pin_position = NULL
                WHERE user_id = :user AND conversation_id = ANY (:ids) AND pinned
                RETURNING conversation_id
                """)
            .param("user", userId).param("ids", ids.toArray(UUID[]::new)).query(UUID.class).list();
        jdbc.sql("""
                UPDATE conversation_members m SET recent_position = o.position
                FROM (SELECT id, ordinality AS position FROM unnest(:ids::uuid[]) WITH ORDINALITY AS t(id, ordinality)) o
                WHERE m.user_id = :user AND m.conversation_id = o.id
                """)
            .param("user", userId).param("ids", ids.toArray(UUID[]::new)).update();
        jdbc.sql("""
                UPDATE conversation_members m SET recent_position = NULL
                FROM conversations c
                WHERE c.id = m.conversation_id AND c.team_id IS NOT DISTINCT FROM CAST(:team AS uuid) AND c.parent_id IS NULL
                  AND m.user_id = :user AND m.recent_position IS NOT NULL AND NOT (m.conversation_id = ANY (:ids))
                """)
            .param("user", userId).param("team", teamId).param("ids", ids.toArray(UUID[]::new)).update();
        return unpinned;
    }

    /** 这一组回到默认顺序：清掉他在这一组里的手动位置（别的组不动）；本来就没有返回 false。 */
    boolean clearListOrder(UUID userId, UUID teamId) {
        return jdbc.sql("""
                UPDATE conversation_members m SET recent_position = NULL
                FROM conversations c
                WHERE c.id = m.conversation_id AND c.team_id IS NOT DISTINCT FROM CAST(:team AS uuid) AND c.parent_id IS NULL
                  AND m.user_id = :user AND m.recent_position IS NOT NULL
                """)
            .param("user", userId).param("team", teamId).update() > 0;
    }

    record PinEntry(UUID id, double position) {
    }

    /** 他在这个会话所属视图（同一个团队，聊天算一个视图）里置顶的会话，按位置从小到大。 */
    List<PinEntry> pinnedInSameView(UUID conversationId, UUID userId) {
        return jdbc.sql("""
                SELECT m.conversation_id, m.pin_position
                FROM conversation_members m
                JOIN conversations c ON c.id = m.conversation_id
                JOIN conversations me ON me.id = :c
                WHERE m.user_id = :user AND m.pinned AND m.pin_position IS NOT NULL
                  AND c.team_id IS NOT DISTINCT FROM me.team_id
                ORDER BY m.pin_position, m.conversation_id
                """)
            .param("c", conversationId).param("user", userId)
            .query((rs, row) -> new PinEntry(rs.getObject("conversation_id", UUID.class), rs.getDouble("pin_position")))
            .list();
    }

    boolean setNotifyLevel(UUID conversationId, UUID userId, String level) {
        return jdbc.sql("""
                UPDATE conversation_members SET notify_level = :level
                WHERE conversation_id = :c AND user_id = :user AND notify_level <> :level
                """)
            .param("c", conversationId).param("user", userId).param("level", level).update() == 1;
    }

    /**
     * 报「读到哪」以后变成什么样。lastRead 是自己读到的位置；visible 是别人看到的，visibleMoved 是它有没有往前走；
     * hidden 是还有没有藏着、别人不知道读了的。
     */
    record ReadMove(long lastRead, long visible, boolean visibleMoved, boolean hidden) {
    }

    private record ReadPosition(long target, long last, long shown, Long heldAt, boolean self) {

        /** 别人看到的读到哪 */
        long visible() {
            return heldAt != null ? heldAt : Math.max(last, shown);
        }
    }

    /**
     * 读到的位置只往前走，也不会超过最新一条。什么都没变时返回空。要在事务里调（先锁住这一行）。
     * late：当时没报上、后来补报的。这期间在别的设备上读过、又点了「标为未读」的话，以前就读到过的（shown_read_seq）不再算，
     * 不然刚标的未读过一会儿自己没了；比那还新的消息照常算读了。
     * hidden：显示为离线时读的。自己的位置照走，别人看到的停在原地（hidden_read_from），直到不隐藏着再读一次。
     * 别人看到的第一次走到这里时顺便记下几点（read_marks）；标为未读以后再读一遍的不记，时间还是第一次那个。「我的笔记」只有自己，不记。
     */
    Optional<ReadMove> markRead(UUID conversationId, UUID userId, long seq, boolean late, boolean hidden) {
        var found = jdbc.sql("""
                SELECT least(:seq, c.last_seq) AS target, m.last_read_seq, m.shown_read_seq, m.hidden_read_from, c.type
                FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id
                WHERE m.conversation_id = :c AND m.user_id = :user
                FOR UPDATE OF m
                """)
            .param("c", conversationId).param("user", userId).param("seq", seq)
            .query((rs, i) -> new ReadPosition(rs.getLong("target"), rs.getLong("last_read_seq"), rs.getLong("shown_read_seq"),
                rs.getObject("hidden_read_from", Long.class), "self".equals(rs.getString("type"))))
            .optional();
        if (found.isEmpty()) {
            return Optional.empty();
        }
        var old = found.get();
        long target = old.target();
        boolean hide = hidden && !old.self();
        boolean reveals = !hide && old.heldAt() != null && target > old.heldAt();
        if ((late && target <= old.shown()) || (target <= old.last() && !reveals)) {
            return Optional.empty();
        }
        long last = Math.max(target, old.last());
        long shown = old.shown();
        Long heldAt = old.heldAt();
        if (reveals) {
            // 藏着的时候标过未读的话，shown 里是藏着读到的地方，换成别人真的看到过的
            shown = old.heldAt();
            heldAt = target < last ? target : null;
        } else if (hide && heldAt == null && target > old.visible()) {
            heldAt = old.visible();
        }
        var now = new ReadPosition(target, last, shown, heldAt, old.self());
        jdbc.sql("""
                UPDATE conversation_members
                SET last_read_seq = :last, shown_read_seq = :shown, hidden_read_from = CAST(:held AS bigint)
                WHERE conversation_id = :c AND user_id = :user
                """)
            .param("c", conversationId).param("user", userId)
            .param("last", last).param("shown", shown).param("held", heldAt).update();
        boolean visibleMoved = now.visible() > old.visible();
        if (visibleMoved && !old.self()) {
            jdbc.sql("""
                    INSERT INTO read_marks (conversation_id, user_id, seq, read_at)
                    VALUES (:c, :user, :seq, now()) ON CONFLICT DO NOTHING
                    """)
                .param("c", conversationId).param("user", userId).param("seq", now.visible()).update();
        }
        return Optional.of(new ReadMove(last, now.visible(), visibleMoved, heldAt != null));
    }

    /**
     * 发消息、转发之后：发送人本来就读完了前一条（last_read_seq >= seq - 1）才跟着挪到 seq，
     * 没读完就发的话位置不动（不然对方会在发送人没看过的消息下面看到「已读」）。自己发的不算未读，所以未读数不受影响。
     */
    void markReadIfCaughtUp(UUID conversationId, UUID userId, long seq) {
        jdbc.sql("""
                UPDATE conversation_members
                SET last_read_seq = :seq
                WHERE conversation_id = :c AND user_id = :user
                  AND last_read_seq >= :seq - 1 AND last_read_seq < :seq
                """)
            .param("c", conversationId).param("user", userId).param("seq", seq).update();
    }

    /**
     * 读到的位置往回退到 seq；已经比 seq 更早（或一样）就不动，返回空。
     * 只退自己的未读：退之前读到哪记在 shown_read_seq，对方那边已经显示的「已读」不收回。
     */
    Optional<Long> moveReadBack(UUID conversationId, UUID userId, long seq) {
        return jdbc.sql("""
                UPDATE conversation_members
                SET last_read_seq = :seq, shown_read_seq = greatest(shown_read_seq, last_read_seq)
                WHERE conversation_id = :c AND user_id = :user AND last_read_seq > :seq
                RETURNING last_read_seq
                """)
            .param("c", conversationId).param("user", userId).param("seq", seq)
            .query(Long.class).optional();
    }

    /** sticker 为 true 是贴纸消息，stickerEmoji 是贴纸配的 emoji（可能为空） */
    record PinRow(UUID messageId, long seq, UUID senderId, String body, Instant createdAt, UUID pinnedBy,
                  boolean sticker, String stickerEmoji) {
    }

    /** 这个会话置顶的消息，最新置顶的在前，最多 3 条。 */
    List<PinRow> pins(UUID conversationId) {
        return jdbc.sql("""
                SELECT m.id, m.seq, m.sender_id, m.body, m.created_at, p.pinned_by,
                       m.sticker IS NOT NULL, m.sticker->>'emoji'
                FROM message_pins p JOIN messages m ON m.id = p.message_id
                WHERE p.conversation_id = :c
                ORDER BY p.pinned_at DESC, m.seq DESC LIMIT 3
                """)
            .param("c", conversationId)
            .query((rs, i) -> new PinRow(rs.getObject(1, UUID.class), rs.getLong(2), rs.getObject(3, UUID.class),
                rs.getString(4), rs.getObject(5, OffsetDateTime.class).toInstant(), rs.getObject(6, UUID.class),
                rs.getBoolean(7), rs.getString(8)))
            .list();
    }

    private static ConversationRow map(ResultSet rs, int row) throws SQLException {
        var lastMessageAt = rs.getObject("last_message_at", OffsetDateTime.class);
        return new ConversationRow(
            rs.getObject("id", UUID.class),
            rs.getObject("team_id", UUID.class),
            rs.getString("type"),
            rs.getString("name"),
            rs.getString("topic"),
            rs.getBoolean("is_private"),
            rs.getBoolean("is_default"),
            rs.getLong("last_seq"),
            lastMessageAt == null ? null : lastMessageAt.toInstant(),
            rs.getBoolean("member"),
            rs.getLong("last_read_seq"),
            rs.getBoolean("read_hidden"),
            rs.getLong("unread_count"),
            rs.getLong("mention_count"),
            rs.getBoolean("pinned"),
            rs.getObject("pin_position", Double.class),
            rs.getString("notify_level"),
            rs.getString("post_policy"),
            rs.getObject("recent_position", Double.class),
            rs.getString("icon_key"),
            rs.getObject("created_by", UUID.class),
            rs.getLong("cleared_seq"),
            rs.getObject("owner_id", UUID.class),
            List.of((UUID[]) rs.getArray("admin_ids").getArray()),
            rs.getString("manage_policy"),
            rs.getObject("parent_id", UUID.class),
            rs.getString("topic_icon"),
            rs.getBoolean("closed"),
            rs.getString("topic_policy"),
            rs.getString("parent_name"),
            rs.getBoolean("workgroup"),
            rs.getObject("channel_id", UUID.class), rs.getString("channel_name"), rs.getBoolean("parent_workgroup"),
            rs.getObject("pv_id", UUID.class) == null ? null : new LastMessageRow(
                rs.getLong("pv_seq"),
                rs.getObject("pv_sender", UUID.class),
                rs.getString("pv_body"),
                rs.getBoolean("pv_deleted"),
                rs.getBoolean("pv_system"),
                rs.getBoolean("pv_call"),
                rs.getBoolean("pv_sticker"),
                rs.getString("pv_sticker_emoji"),
                rs.getString("pv_file"),
                rs.getString("pv_system_type"),
                rs.getString("pv_system_name"),
                (Integer) rs.getObject("pv_round_ms")));
    }

    /** 从我的列表里拿掉（hidden）或放回来。变了返回 true。 */
    boolean setListHidden(UUID conversationId, UUID userId, boolean hidden) {
        return jdbc.sql("""
                UPDATE conversation_members SET list_hidden = :hidden
                WHERE conversation_id = :c AND user_id = :user AND list_hidden <> :hidden
                """)
            .param("c", conversationId).param("user", userId).param("hidden", hidden).update() == 1;
    }

    /** 清空聊天记录：清空到的位置推到 least(seq, last_seq)，只往前走。返回新的位置；没变返回空。 */
    Optional<Long> clear(UUID conversationId, UUID userId, long seq) {
        return jdbc.sql("""
                UPDATE conversation_members m SET cleared_seq = least(:seq, c.last_seq)
                FROM conversations c
                WHERE c.id = m.conversation_id AND m.conversation_id = :c AND m.user_id = :user
                  AND least(:seq, c.last_seq) > m.cleared_seq
                RETURNING m.cleared_seq
                """)
            .param("c", conversationId).param("user", userId).param("seq", seq)
            .query(Long.class).optional();
    }
}
