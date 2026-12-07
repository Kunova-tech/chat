-- 置顶的先后顺序：每个人自己的，按视图（团队，聊天算一个视图）分开排；数字小的在上面。
ALTER TABLE conversation_members ADD COLUMN pin_position double precision;

-- 已经置顶的：每个人、每个视图里按最近有消息的从新到旧排成 1..n
UPDATE conversation_members m SET pin_position = r.pos
FROM (
    SELECT cm.conversation_id, cm.user_id,
           row_number() OVER (PARTITION BY cm.user_id, c.team_id
                              ORDER BY c.last_message_at DESC NULLS LAST, c.id) AS pos
    FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id
    WHERE cm.pinned
) r
WHERE m.conversation_id = r.conversation_id AND m.user_id = r.user_id;
