-- 同一个人对同一个日历事件只留一条邀请：移出名单再邀请时更新那一条，不再多出一条（和「回应」一样）。
-- 先把以前重复的去掉，留最新的。
DELETE FROM activity_items a USING activity_items b
WHERE a.kind = 'calendar_invite' AND b.kind = 'calendar_invite'
  AND a.user_id = b.user_id AND a.event_id = b.event_id
  AND (b.created_at, b.id) > (a.created_at, a.id);

CREATE UNIQUE INDEX activity_items_one_invite ON activity_items (user_id, event_id)
    WHERE kind = 'calendar_invite';

-- 自己删掉的消息、清空了的聊天记录，以前还会因为别人点了表情又冒出动态：已经冒出来的去掉。
DELETE FROM activity_items a USING message_hidden h
WHERE h.user_id = a.user_id AND h.message_id = a.message_id;

DELETE FROM activity_items a USING conversation_members m
WHERE m.user_id = a.user_id AND m.conversation_id = a.conversation_id AND a.message_seq <= m.cleared_seq;
