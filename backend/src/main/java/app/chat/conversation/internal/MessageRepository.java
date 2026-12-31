package app.chat.conversation.internal;

import app.chat.conversation.MessageAttachments;
import app.chat.conversation.internal.ConversationDtos.SystemEvent;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

@Repository
class MessageRepository {

    record MessageRow(UUID id, UUID teamId, UUID conversationId, long seq, long updatedSeq, UUID senderId,
                      UUID clientMsgId, String body, UUID replyToId, boolean mentionsAll, Instant editedAt, Instant deletedAt, Instant createdAt,
                      ConversationDtos.CallInfo callInfo, SystemEvent systemEvent,
                      ConversationDtos.ForwardedFrom forwardedFrom, ConversationDtos.StickerInfo sticker,
                      MessageAttachments.FileQuote fileQuote, ConversationDtos.WorkCard workCard) {

        boolean deleted() {
            return deletedAt != null;
        }
    }

    record Reaction(String emoji, List<UUID> userIds) {
    }

    private static final String SELECT = """
        SELECT id, team_id, conversation_id, seq, updated_seq, sender_id, client_msg_id, body, reply_to_id,
               mentions_all, edited_at, deleted_at, created_at, call_info::text AS call_info,
               system_event::text AS system_event, forwarded_from::text AS forwarded_from,
               sticker::text AS sticker, file_quote::text AS file_quote, work_card::text AS work_card
        FROM messages
        """;

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final JdbcClient jdbc;

    MessageRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Optional<MessageRow> findById(UUID id) {
        return jdbc.sql(SELECT + " WHERE id = :id").param("id", id).query(MessageRepository::map).optional();
    }

    Optional<MessageRow> findByClientId(UUID senderId, UUID clientMsgId) {
        return jdbc.sql(SELECT + " WHERE sender_id = :sender AND client_msg_id = :client")
            .param("sender", senderId).param("client", clientMsgId)
            .query(MessageRepository::map).optional();
    }

    /**
     * 锁住会话这一行直到事务结束。编辑、撤回、表情先拿锁再看消息的当前状态，
     * 同一个会话里的改动一个一个来，取到的号和最终状态一致。
     */
    void lockConversation(UUID conversationId) {
        jdbc.sql("SELECT id FROM conversations WHERE id = :c FOR UPDATE")
            .param("c", conversationId).query(UUID.class).optional();
    }

    long lastSeq(UUID conversationId) {
        return jdbc.sql("SELECT last_seq FROM conversations WHERE id = :c")
            .param("c", conversationId).query(Long.class).single();
    }

    /**
     * 给新消息（或回复）取下一个 seq（ADR-0004）。这条 UPDATE 会锁住会话这一行直到事务结束，
     * 所以同一个会话里的号码一个一个地拿，连续、不重复。
     * 私聊和小群有了新消息，每个人拖出来的「最近」位置都清掉：手动排过顺序也照样跳到最上面（频道的顺序不动）。
     */
    long nextSeq(UUID conversationId) {
        long seq = jdbc.sql("""
                UPDATE conversations SET last_seq = last_seq + 1, last_message_at = now(), updated_at = now()
                WHERE id = :c RETURNING last_seq
                """)
            .param("c", conversationId).query(Long.class).single();
        jdbc.sql("""
                UPDATE conversation_members m SET recent_position = NULL
                FROM conversations c
                WHERE c.id = m.conversation_id AND c.id = :c AND c.team_id IS NULL AND m.recent_position IS NOT NULL
                """)
            .param("c", conversationId).update();
        return seq;
    }

    /** 编辑、撤回、表情也占一个号，但不算「最近有新消息」。 */
    long nextChangeSeq(UUID conversationId) {
        return jdbc.sql("UPDATE conversations SET last_seq = last_seq + 1 WHERE id = :c RETURNING last_seq")
            .param("c", conversationId).query(Long.class).single();
    }

    MessageRow insert(UUID teamId, UUID conversationId, long seq, UUID senderId, UUID clientMsgId, String body,
                      UUID replyToId, boolean mentionsAll) {
        return insert(teamId, conversationId, seq, senderId, clientMsgId, body, replyToId, mentionsAll, null);
    }

    /** systemEvent 不为空就是系统消息（比如小群改名）：正文是空的，不算未读、不进搜索。 */
    MessageRow insert(UUID teamId, UUID conversationId, long seq, UUID senderId, UUID clientMsgId, String body,
                      UUID replyToId, boolean mentionsAll, SystemEvent systemEvent) {
        return insert(teamId, conversationId, seq, senderId, clientMsgId, body, replyToId, mentionsAll, systemEvent,
            null);
    }

    /** forwardedFrom 不为空就是转发来的消息（只用来显示「转发自」）。 */
    MessageRow insert(UUID teamId, UUID conversationId, long seq, UUID senderId, UUID clientMsgId, String body,
                      UUID replyToId, boolean mentionsAll, SystemEvent systemEvent,
                      ConversationDtos.ForwardedFrom forwardedFrom) {
        return insert(teamId, conversationId, seq, senderId, clientMsgId, body, replyToId, mentionsAll, systemEvent,
            forwardedFrom, null);
    }

    /** sticker 不为空就是贴纸消息（正文为空）。 */
    MessageRow insert(UUID teamId, UUID conversationId, long seq, UUID senderId, UUID clientMsgId, String body,
                      UUID replyToId, boolean mentionsAll, SystemEvent systemEvent,
                      ConversationDtos.ForwardedFrom forwardedFrom, ConversationDtos.StickerInfo sticker) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO messages (id, team_id, conversation_id, seq, updated_seq, sender_id, client_msg_id, body,
                                      reply_to_id, mentions_all, system_event, forwarded_from, sticker)
                VALUES (:id, :team, :c, :seq, :seq, :sender, :client, :body, :root, :all, CAST(:event AS jsonb),
                        CAST(:forwarded AS jsonb), CAST(:sticker AS jsonb))
                """)
            .param("id", id).param("team", teamId).param("c", conversationId).param("seq", seq)
            .param("sender", senderId).param("client", clientMsgId).param("body", body)
            .param("root", replyToId).param("all", mentionsAll)
            .param("event", systemEvent == null ? null : JSON.writeValueAsString(systemEvent))
            .param("forwarded", forwardedFrom == null ? null : JSON.writeValueAsString(forwardedFrom))
            .param("sticker", sticker == null ? null : JSON.writeValueAsString(sticker))
            .update();
        return findById(id).orElseThrow();
    }

    /** 给刚写好的消息记上引用了文件的哪里 */
    MessageRow setFileQuote(UUID id, MessageAttachments.FileQuote quote) {
        jdbc.sql("UPDATE messages SET file_quote = CAST(:quote AS jsonb) WHERE id = :id")
            .param("id", id).param("quote", JSON.writeValueAsString(quote)).update();
        return findById(id).orElseThrow();
    }

    /** 给刚写好的消息带上工作卡片 */
    MessageRow setWorkCard(UUID id, ConversationDtos.WorkCard card) {
        jdbc.sql("UPDATE messages SET work_card = CAST(:card AS jsonb) WHERE id = :id")
            .param("id", id).param("card", JSON.writeValueAsString(card)).update();
        return findById(id).orElseThrow();
    }

    // ---- 置顶 ----

    /** 置顶这条消息；已经置顶返回 false。 */
    boolean addPin(UUID conversationId, UUID messageId, UUID userId) {
        return jdbc.sql("""
                INSERT INTO message_pins (conversation_id, message_id, pinned_by) VALUES (:c, :m, :user)
                ON CONFLICT DO NOTHING
                """)
            .param("c", conversationId).param("m", messageId).param("user", userId).update() == 1;
    }

    /** 取消置顶；本来就没置顶返回 false。 */
    boolean removePin(UUID messageId) {
        return jdbc.sql("DELETE FROM message_pins WHERE message_id = :m").param("m", messageId).update() == 1;
    }

    boolean isPinned(UUID messageId) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM message_pins WHERE message_id = :m)")
            .param("m", messageId).query(Boolean.class).single();
    }

    int pinCount(UUID conversationId) {
        return jdbc.sql("SELECT count(*) FROM message_pins WHERE conversation_id = :c")
            .param("c", conversationId).query(Integer.class).single();
    }

    /**
     * 通话记录消息：没有正文，call_info 存通话信息；unreadFor 是算未读的人（空数组 = 谁都不算）。
     * clientMsgId 用通话 id：同一通话重复记录时撞唯一约束，不会出现两条。
     */
    MessageRow insertCallRecord(UUID teamId, UUID conversationId, long seq, UUID callerId, ConversationDtos.CallInfo info,
                                Collection<UUID> unreadFor) {
        var id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO messages (id, team_id, conversation_id, seq, updated_seq, sender_id, client_msg_id, body,
                                      mentions_all, call_info, unread_for)
                VALUES (:id, :team, :c, :seq, :seq, :sender, :client, '', false, CAST(:info AS jsonb),
                        CAST(:unread AS uuid[]))
                """)
            .param("id", id).param("team", teamId).param("c", conversationId).param("seq", seq)
            .param("sender", callerId).param("client", info.callId())
            .param("info", JSON.writeValueAsString(info))
            .param("unread", "{" + String.join(",", unreadFor.stream().map(UUID::toString).toList()) + "}")
            .update();
        return findById(id).orElseThrow();
    }

    private static ConversationDtos.CallInfo callInfo(String json) {
        return json == null ? null : JSON.readValue(json, ConversationDtos.CallInfo.class);
    }

    /** 会话里最新的一条消息（不算已经撤回的） */
    Optional<MessageRow> latest(UUID conversationId) {
        return jdbc.sql(SELECT + " WHERE conversation_id = :c AND deleted_at IS NULL ORDER BY seq DESC LIMIT 1")
            .param("c", conversationId).query(MessageRepository::map).optional();
    }

    /** 这个人 since 之后在这个会话里给这个文件留的最新一条文件更新提醒（ADR-0029，合并用） */
    Optional<MessageRow> latestFileNotice(UUID conversationId, UUID senderId, UUID itemId, Instant since) {
        return jdbc.sql(SELECT + """
                 WHERE conversation_id = :c AND sender_id = :sender AND deleted_at IS NULL
                   AND system_event->>'type' = 'file_updated' AND system_event->'file'->>'itemId' = :item
                   AND created_at > :since
                 ORDER BY seq DESC LIMIT 1
                """)
            .param("c", conversationId).param("sender", senderId).param("item", itemId.toString())
            .param("since", since.atOffset(ZoneOffset.UTC)).query(MessageRepository::map).optional();
    }

    /** 改系统消息的内容（文件更新提醒合并时），占一个改动号 */
    void updateSystemEvent(UUID id, SystemEvent event, long seq) {
        jdbc.sql("UPDATE messages SET system_event = CAST(:event AS jsonb), updated_seq = :seq WHERE id = :id")
            .param("id", id).param("event", JSON.writeValueAsString(event)).param("seq", seq).update();
    }

    void updateBody(UUID id, String body, boolean mentionsAll, long seq) {
        jdbc.sql("""
                UPDATE messages SET body = :body, mentions_all = :all, edited_at = now(), updated_seq = :seq
                WHERE id = :id
                """)
            .param("id", id).param("body", body).param("all", mentionsAll).param("seq", seq).update();
    }

    /** 编辑前存下旧的一版正文（V40）。writtenAt：这一版写下的时间（原文是发送时间，之后是那次编辑的时间） */
    void saveVersion(UUID messageId, String body, Instant writtenAt) {
        jdbc.sql("INSERT INTO message_edits (message_id, body, written_at) VALUES (:id, :body, :at)")
            .param("id", messageId).param("body", body).param("at", writtenAt.atOffset(ZoneOffset.UTC)).update();
    }

    /** 存下的旧版本，新的在前 */
    List<ConversationDtos.EditVersion> versions(UUID messageId) {
        return jdbc.sql("SELECT body, written_at FROM message_edits WHERE message_id = :id ORDER BY id DESC")
            .param("id", messageId)
            .query((rs, n) -> new ConversationDtos.EditVersion(rs.getString("body"), instant(rs, "written_at")))
            .list();
    }

    /** viewer 看得到这条消息吗：没有自己删掉，也不在清空的范围里（V39） */
    boolean visibleTo(UUID messageId, UUID viewer, long cleared) {
        return jdbc.sql("SELECT count(*) FROM messages WHERE id = :id" + VISIBLE)
            .param("id", messageId).param("viewer", viewer).param("cleared", cleared)
            .query(Long.class).single() > 0;
    }

    /** 撤回：只清空正文（和贴纸），留下这一行，seq 不会空出来。编辑记录一起删掉。 */
    void markDeleted(UUID id, long seq) {
        jdbc.sql("""
                UPDATE messages SET body = '', sticker = NULL, file_quote = NULL, work_card = NULL, mentions_all = false, deleted_at = now(),
                                    updated_seq = :seq
                WHERE id = :id
                """)
            .param("id", id).param("seq", seq).update();
        jdbc.sql("DELETE FROM message_reactions WHERE message_id = :id").param("id", id).update();
        jdbc.sql("DELETE FROM mentions WHERE message_id = :id").param("id", id).update();
        jdbc.sql("DELETE FROM message_edits WHERE message_id = :id").param("id", id).update();
    }

    void setUpdatedSeq(UUID id, long seq) {
        jdbc.sql("UPDATE messages SET updated_seq = :seq WHERE id = :id").param("id", id).param("seq", seq).update();
    }

    /**
     * viewer 看得到的消息：号比他清空到的位置大，也不是他自己删掉的（只对自己删除，V39）。
     * :viewer 和 :cleared 两个参数由调用方给。
     */
    private static final String VISIBLE = """
         AND seq > :cleared
         AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.user_id = :viewer AND h.message_id = messages.id)
        """;

    /** 最新的 limit 条消息（viewer 看得到的），按 seq 降序。 */
    List<MessageRow> latest(UUID conversationId, UUID viewer, long cleared, int limit) {
        return jdbc.sql(SELECT + " WHERE conversation_id = :c" + VISIBLE + " ORDER BY seq DESC LIMIT :limit")
            .param("c", conversationId).param("viewer", viewer).param("cleared", cleared).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    /** seq 比 before 小的 limit 条消息（viewer 看得到的），按 seq 降序。 */
    List<MessageRow> before(UUID conversationId, UUID viewer, long cleared, long before, int limit) {
        return jdbc.sql(SELECT + " WHERE conversation_id = :c AND seq < :before" + VISIBLE
                + " ORDER BY seq DESC LIMIT :limit")
            .param("c", conversationId).param("viewer", viewer).param("cleared", cleared)
            .param("before", before).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    /**
     * 正文里有网址的消息（viewer 看得到、没撤回的普通消息），按 seq 排；cursor 有值时接着它往后翻。
     * 先用 ILIKE 粗筛，真正的网址由 {@link Links} 找
     */
    List<MessageRow> withLinks(UUID conversationId, UUID viewer, long cleared, LinkQuery query, int limit) {
        return jdbc.sql(SELECT + """
                 WHERE conversation_id = :c AND deleted_at IS NULL AND system_event IS NULL AND call_info IS NULL
                   AND body ILIKE '%http%'
                   AND (CAST(:sender AS uuid) IS NULL OR sender_id = :sender)
                   AND (CAST(:cursor AS bigint) IS NULL OR seq
                """ + (query.oldestFirst() ? ">" : "<") + " :cursor)" + VISIBLE
                + " ORDER BY seq " + (query.oldestFirst() ? "ASC" : "DESC") + " LIMIT :limit")
            .param("c", conversationId).param("viewer", viewer).param("cleared", cleared)
            .param("sender", query.sender()).param("cursor", query.cursor()).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    /** sender 有值时只要这个人发的；oldestFirst 旧的在前；cursor 是上一页看到哪条消息了 */
    record LinkQuery(UUID sender, boolean oldestFirst, Long cursor) {
    }

    /** 数链接用：谁、什么时候、正文 */
    record LinkBody(UUID senderId, Instant createdAt, String body) {
    }

    /** 上面那些消息（不分页、不筛人），只拿数链接要用的几列 */
    List<LinkBody> linkBodies(UUID conversationId, UUID viewer, long cleared) {
        return jdbc.sql("""
                SELECT sender_id, created_at, body FROM messages
                 WHERE conversation_id = :c AND deleted_at IS NULL AND system_event IS NULL AND call_info IS NULL
                   AND body ILIKE '%http%'
                """ + VISIBLE)
            .param("c", conversationId).param("viewer", viewer).param("cleared", cleared)
            .query((rs, i) -> new LinkBody(rs.getObject("sender_id", UUID.class),
                rs.getObject("created_at", OffsetDateTime.class).toInstant(), rs.getString("body")))
            .list();
    }

    /** 断线补齐：updated_seq 在 (after, upTo] 之间、viewer 看得到的消息，按 updated_seq 升序。 */
    List<MessageRow> changedAfter(UUID conversationId, UUID viewer, long cleared, long after, long upTo, int limit) {
        return jdbc.sql(SELECT + " WHERE conversation_id = :c AND updated_seq > :after AND updated_seq <= :upTo"
                + VISIBLE + " ORDER BY updated_seq, seq LIMIT :limit")
            .param("c", conversationId).param("viewer", viewer).param("cleared", cleared)
            .param("after", after).param("upTo", upTo).param("limit", limit)
            .query(MessageRepository::map).list();
    }

    // ---- 只对自己删除（V39） ----

    /** 记下 viewer 删掉了这几条（都在同一个会话里）；已经删过的跳过。返回这次真正新删的 id。 */
    List<UUID> hide(UUID viewer, UUID conversationId, Collection<UUID> messageIds, long hiddenSeq) {
        var added = new ArrayList<UUID>();
        for (var id : messageIds) {
            int n = jdbc.sql("""
                    INSERT INTO message_hidden (user_id, message_id, conversation_id, hidden_seq)
                    VALUES (:user, :m, :c, :seq) ON CONFLICT DO NOTHING
                    """)
                .param("user", viewer).param("m", id).param("c", conversationId).param("seq", hiddenSeq).update();
            if (n == 1) {
                added.add(id);
            }
        }
        return added;
    }

    /** viewer 在这个会话里、hidden_seq >= after 时删掉的消息 id（补拉时告诉别的设备） */
    List<UUID> hiddenSince(UUID conversationId, UUID viewer, long after) {
        return jdbc.sql("""
                SELECT message_id FROM message_hidden
                WHERE user_id = :user AND conversation_id = :c AND hidden_seq >= :after
                """)
            .param("user", viewer).param("c", conversationId).param("after", after).query(UUID.class).list();
    }

    /** 清空到 seq 以后，这之前单条删除的记录用不着了 */
    void forgetHiddenUpTo(UUID conversationId, UUID viewer, long seq) {
        jdbc.sql("""
                DELETE FROM message_hidden m USING messages x
                WHERE m.user_id = :user AND m.conversation_id = :c AND x.id = m.message_id AND x.seq <= :seq
                """)
            .param("user", viewer).param("c", conversationId).param("seq", seq).update();
    }

    /** 被回复的消息（引用里要显示），一次查完 */
    Map<UUID, MessageRow> findByIds(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return Map.of();
        }
        var result = new HashMap<UUID, MessageRow>();
        jdbc.sql(SELECT + " WHERE id IN (:ids)").param("ids", ids)
            .query(MessageRepository::map).list().forEach(r -> result.put(r.id(), r));
        return result;
    }

    // ---- 表情 ----

    boolean addReaction(UUID messageId, UUID teamId, UUID userId, String emoji) {
        return jdbc.sql("""
                INSERT INTO message_reactions (message_id, team_id, user_id, emoji) VALUES (:m, :team, :user, :emoji)
                ON CONFLICT DO NOTHING
                """)
            .param("m", messageId).param("team", teamId).param("user", userId).param("emoji", emoji)
            .update() == 1;
    }

    boolean removeReaction(UUID messageId, UUID userId, String emoji) {
        return jdbc.sql("DELETE FROM message_reactions WHERE message_id = :m AND user_id = :user AND emoji = :emoji")
            .param("m", messageId).param("user", userId).param("emoji", emoji).update() == 1;
    }

    /** 去掉这个人在这条消息上除 keep 以外的表情（每人只留一个）。去掉了任何一个就返回 true。 */
    boolean removeOtherReactions(UUID messageId, UUID userId, String keep) {
        return jdbc.sql("DELETE FROM message_reactions WHERE message_id = :m AND user_id = :user AND emoji <> :keep")
            .param("m", messageId).param("user", userId).param("keep", keep).update() > 0;
    }

    /** 每条消息的表情，按第一次有人用的先后排；每个表情里的人按先后排。 */
    Map<UUID, List<Reaction>> reactions(Collection<UUID> messageIds) {
        var grouped = new HashMap<UUID, LinkedHashMap<String, List<UUID>>>();
        if (messageIds.isEmpty()) {
            return Map.of();
        }
        jdbc.sql("""
                SELECT message_id, emoji, user_id FROM message_reactions
                WHERE message_id IN (:ids) ORDER BY created_at, user_id
                """)
            .param("ids", messageIds)
            .query(rs -> {
                grouped.computeIfAbsent(rs.getObject(1, UUID.class), k -> new LinkedHashMap<>())
                    .computeIfAbsent(rs.getString(2), k -> new ArrayList<>())
                    .add(rs.getObject(3, UUID.class));
            });
        var result = new HashMap<UUID, List<Reaction>>();
        grouped.forEach((id, byEmoji) -> result.put(id,
            byEmoji.entrySet().stream().map(e -> new Reaction(e.getKey(), List.copyOf(e.getValue()))).toList()));
        return result;
    }

    // ---- @提及 ----

    void replaceMentions(UUID messageId, UUID teamId, UUID conversationId, Collection<UUID> userIds) {
        jdbc.sql("DELETE FROM mentions WHERE message_id = :m").param("m", messageId).update();
        for (var userId : userIds) {
            jdbc.sql("""
                    INSERT INTO mentions (message_id, user_id, team_id, conversation_id) VALUES (:m, :user, :team, :c)
                    ON CONFLICT DO NOTHING
                    """)
                .param("m", messageId).param("user", userId).param("team", teamId).param("c", conversationId)
                .update();
        }
    }

    Map<UUID, List<UUID>> mentionIds(Collection<UUID> messageIds) {
        var result = new HashMap<UUID, List<UUID>>();
        if (messageIds.isEmpty()) {
            return result;
        }
        jdbc.sql("SELECT message_id, user_id FROM mentions WHERE message_id IN (:ids) ORDER BY user_id")
            .param("ids", messageIds)
            .query(rs -> {
                result.computeIfAbsent(rs.getObject(1, UUID.class), k -> new ArrayList<>()).add(rs.getObject(2, UUID.class));
            });
        return result;
    }

    private static MessageRow map(ResultSet rs, int row) throws SQLException {
        var event = rs.getString("system_event");
        var forwarded = rs.getString("forwarded_from");
        var sticker = rs.getString("sticker");
        var quote = rs.getString("file_quote");
        var card = rs.getString("work_card");
        return new MessageRow(
            rs.getObject("id", UUID.class),
            rs.getObject("team_id", UUID.class),
            rs.getObject("conversation_id", UUID.class),
            rs.getLong("seq"),
            rs.getLong("updated_seq"),
            rs.getObject("sender_id", UUID.class),
            rs.getObject("client_msg_id", UUID.class),
            rs.getString("body"),
            rs.getObject("reply_to_id", UUID.class),
            rs.getBoolean("mentions_all"),
            instant(rs, "edited_at"),
            instant(rs, "deleted_at"),
            instant(rs, "created_at"),
            callInfo(rs.getString("call_info")),
            event == null ? null : JSON.readValue(event, SystemEvent.class),
            forwarded == null ? null : JSON.readValue(forwarded, ConversationDtos.ForwardedFrom.class),
            sticker == null ? null : JSON.readValue(sticker, ConversationDtos.StickerInfo.class),
            quote == null ? null : JSON.readValue(quote, MessageAttachments.FileQuote.class),
            card == null ? null : JSON.readValue(card, ConversationDtos.WorkCard.class));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
