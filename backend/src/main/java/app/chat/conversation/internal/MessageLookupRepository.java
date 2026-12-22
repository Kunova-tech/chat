package app.chat.conversation.internal;

import app.chat.conversation.MessageLookup;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** {@link MessageLookup} 的实现：一次查出一批消息的开头和附件数。 */
@Repository
class MessageLookupRepository implements MessageLookup {

    private final JdbcClient jdbc;

    MessageLookupRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Map<UUID, MessageBrief> briefs(Collection<UUID> messageIds) {
        var result = new HashMap<UUID, MessageBrief>();
        if (messageIds.isEmpty()) {
            return result;
        }
        var counts = new HashMap<UUID, Integer>();
        var voices = new HashMap<UUID, Integer>();
        var rounds = new HashMap<UUID, Integer>();
        jdbc.sql("""
                SELECT message_id, count(*) AS n, max(duration_ms) AS voice_ms,
                       bool_or(round) AS has_round, max(coalesce(video_ms, 0)) FILTER (WHERE round) AS round_ms
                FROM attachments WHERE message_id IN (:ids) GROUP BY message_id
                """)
            .param("ids", messageIds)
            .query(rs -> {
                var id = rs.getObject("message_id", UUID.class);
                counts.put(id, rs.getInt("n"));
                var voiceMs = (Integer) rs.getObject("voice_ms");
                if (voiceMs != null) {
                    voices.put(id, voiceMs);
                }
                if (rs.getBoolean("has_round")) {
                    rounds.put(id, rs.getInt("round_ms"));
                }
            });
        jdbc.sql("""
                SELECT id, conversation_id, seq, sender_id, body, deleted_at, sticker IS NOT NULL AS is_sticker,
                       sticker->>'emoji' AS sticker_emoji
                FROM messages WHERE id IN (:ids)
                """)
            .param("ids", messageIds)
            .query(rs -> {
                var id = rs.getObject("id", UUID.class);
                boolean deleted = rs.getObject("deleted_at") != null;
                boolean sticker = !deleted && rs.getBoolean("is_sticker");
                var emoji = rs.getString("sticker_emoji");
                var text = deleted ? "" : sticker ? (emoji == null ? "" : emoji) : preview(rs.getString("body"));
                result.put(id, new MessageBrief(id, rs.getObject("conversation_id", UUID.class), rs.getLong("seq"),
                    rs.getObject("sender_id", UUID.class), text, deleted, deleted ? 0 : counts.getOrDefault(id, 0),
                    deleted ? null : voices.get(id), deleted ? null : rounds.get(id), sticker));
            });
        return result;
    }

    @Override
    public Set<UUID> hiddenFrom(UUID userId, Collection<UUID> messageIds) {
        if (messageIds.isEmpty()) {
            return Set.of();
        }
        return new HashSet<>(jdbc.sql("""
                SELECT x.id FROM messages x
                WHERE x.id IN (:ids) AND (
                    EXISTS (SELECT 1 FROM message_hidden h WHERE h.user_id = :user AND h.message_id = x.id)
                    OR EXISTS (SELECT 1 FROM conversation_members m
                               WHERE m.user_id = :user AND m.conversation_id = x.conversation_id AND x.seq <= m.cleared_seq))
                """)
            .param("ids", messageIds).param("user", userId).query(UUID.class).list());
    }

    /** 和推送里的预览同一个规则：压掉空白，最多 140 字符。 */
    static String preview(String body) {
        var text = InlineImages.plain(body).strip().replaceAll("\\s+", " ");
        return text.length() > 140 ? text.substring(0, 140) + "…" : text;
    }
}
