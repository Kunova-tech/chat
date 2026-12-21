-- 正式库上看会话列表查询会不会触发 JIT（docs/perf/baseline-2026-12-21.md 第三步）。只读事务，挑聊天最多的人（id 放在变量里不打出来），
-- 只看输出里的 JIT 和 Execution Time。用法见 runbook 的 compose exec postgres psql；查询照 ConversationRepository.listChats 抄的，那边改了要跟着改
BEGIN READ ONLY;
SELECT cm.user_id AS u FROM conversation_members cm JOIN conversations cc ON cc.id = cm.conversation_id WHERE cc.team_id IS NULL GROUP BY cm.user_id ORDER BY count(*) DESC LIMIT 1 \gset
SELECT count(*) AS chats FROM conversation_members WHERE user_id = :'u';
SET jit = on;
EXPLAIN (ANALYZE, TIMING ON)
SELECT c.id, c.team_id, c.type, c.name, c.topic, c.is_private, c.is_default, c.last_seq, c.last_message_at,
       m.user_id IS NOT NULL AS member,
       coalesce(m.last_read_seq, 0) AS last_read_seq,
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
       (SELECT p.name FROM conversations p WHERE p.id = c.parent_id) AS parent_name,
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
LEFT JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = :'u'::uuid
LEFT JOIN LATERAL (
    SELECT x.id, x.seq, x.sender_id, x.body, x.deleted_at, x.system_event, x.call_info, x.sticker
    FROM messages x
    WHERE m.user_id IS NOT NULL AND x.conversation_id = c.id AND x.seq > coalesce(m.cleared_seq, 0)
      AND NOT EXISTS (SELECT 1 FROM message_hidden h WHERE h.user_id = m.user_id AND h.message_id = x.id)
    ORDER BY x.seq DESC LIMIT 1) pv ON true
 WHERE c.team_id IS NULL AND m.user_id IS NOT NULL AND NOT (m.list_hidden AND c.last_seq <= m.cleared_seq) ORDER BY coalesce(c.last_message_at, c.created_at) DESC;

ROLLBACK;