-- 「删除聊天」（只对自己，私聊和小群）：聊天记录清空，聊天从自己的列表里拿掉。
-- 只在之后没有新消息时不显示（last_seq 不超过 cleared_seq）；有人再发消息、自己再找他聊天，它就回来。
-- 以前「清空聊天记录」也会把聊天从列表里拿掉（网页自己藏的）；现在清空只清记录，删除才拿掉。
ALTER TABLE conversation_members ADD COLUMN list_hidden boolean NOT NULL DEFAULT false;

-- 以前清空过、之后没有新消息的聊天：照旧不在列表里
UPDATE conversation_members m SET list_hidden = true
FROM conversations c
WHERE c.id = m.conversation_id AND c.team_id IS NULL AND m.cleared_seq > 0 AND c.last_seq <= m.cleared_seq;
