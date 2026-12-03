-- 冲刺 3：回复串、表情回应、编辑和撤回、@提及。
-- 编辑、撤回、表情、新回复都会从会话的 last_seq 取一个新号，写进消息的 updated_seq。
-- 断线补拉按 updated_seq 拉，所以离线期间别人改过的旧消息也会一起回来（docs/events.md）。

ALTER TABLE messages
    ADD COLUMN updated_seq   bigint,
    ADD COLUMN reply_count   integer     NOT NULL DEFAULT 0,
    ADD COLUMN last_reply_at timestamptz,
    -- @频道：会话里所有人都算被提及
    ADD COLUMN mentions_all  boolean     NOT NULL DEFAULT false;

UPDATE messages SET updated_seq = seq;
ALTER TABLE messages ALTER COLUMN updated_seq SET NOT NULL;

CREATE INDEX messages_updated_idx ON messages (conversation_id, updated_seq);
CREATE INDEX messages_thread_idx ON messages (thread_root_id, seq) WHERE thread_root_id IS NOT NULL;

CREATE TABLE message_reactions (
    message_id  uuid        NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    user_id     uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    team_id     uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    emoji       varchar(16) NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (message_id, user_id, emoji)
);

-- 被 @ 的人。「需要你处理」= 读到的位置之后、提到我的消息数，不单独记已读
CREATE TABLE mentions (
    message_id       uuid NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    user_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    team_id          uuid NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    conversation_id  uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    PRIMARY KEY (message_id, user_id)
);
CREATE INDEX mentions_user_idx ON mentions (user_id, conversation_id);
