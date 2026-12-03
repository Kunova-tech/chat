-- 回复改成在聊天里直接显示，带原消息的引用，不再有单独的回复串。
-- 任何消息都能被回复（包括回复），所以不需要回复数。
ALTER TABLE messages RENAME COLUMN thread_root_id TO reply_to_id;
ALTER TABLE messages DROP COLUMN reply_count;
ALTER TABLE messages DROP COLUMN last_reply_at;
DROP INDEX IF EXISTS messages_thread_idx;
