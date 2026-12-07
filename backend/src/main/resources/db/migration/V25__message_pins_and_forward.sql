-- 置顶消息：每个会话最多 3 条（上限在代码里检查）；消息整行删除时置顶跟着删，撤回由代码取消置顶。
CREATE TABLE message_pins (
    conversation_id uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    message_id      uuid        NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    pinned_by       uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    pinned_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (conversation_id, message_id)
);
CREATE INDEX message_pins_recent_idx ON message_pins (conversation_id, pinned_at DESC);

-- 转发的消息：只记「转发自谁、哪个会话」，用来显示「转发自 某某」，不跟原消息联动。
-- 形如 {"senderId":"…","conversationId":"…"}，普通消息为空。
ALTER TABLE messages ADD COLUMN forwarded_from jsonb;
