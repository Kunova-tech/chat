-- 只对自己删除：删一条消息、清空私聊 / 小群的聊天记录，都只是自己看不到，别人照常看得到，消息本身不动。
-- 和撤回（为所有人，deleted_at）是两回事。

-- 自己删掉的单条消息。hidden_seq 是删的时候会话的 last_seq：别的设备断线重连补拉（after=x）时，
-- hidden_seq >= x 的这几条跟着返回，让它们也拿掉（删除不占会话的号）。
CREATE TABLE message_hidden (
    user_id         uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    message_id      uuid        NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    conversation_id uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    hidden_seq      bigint      NOT NULL,
    hidden_at       timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, message_id)
);
CREATE INDEX message_hidden_conversation ON message_hidden (user_id, conversation_id, hidden_seq);

-- 清空聊天记录：号不超过它的消息我都看不到；之后的新消息照常显示
ALTER TABLE conversation_members ADD COLUMN cleared_seq bigint NOT NULL DEFAULT 0;
