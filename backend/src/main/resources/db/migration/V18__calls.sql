-- 通话：calls 记一次通话，call_participants 记每个人的状态；通话结束后在会话里放一条通话记录消息

CREATE TABLE calls (
    id              uuid PRIMARY KEY,
    conversation_id uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    kind            text        NOT NULL CHECK (kind IN ('voice', 'video', 'meeting')),
    started_by      uuid        NOT NULL REFERENCES users (id),
    started_at      timestamptz NOT NULL,
    answered_at     timestamptz,
    ended_at        timestamptz,
    end_reason      text
);

-- 一个会话同时只有一个进行中的通话
CREATE UNIQUE INDEX calls_one_active_per_conversation ON calls (conversation_id) WHERE ended_at IS NULL;

CREATE TABLE call_participants (
    call_id       uuid        NOT NULL REFERENCES calls (id) ON DELETE CASCADE,
    user_id       uuid        NOT NULL REFERENCES users (id),
    state         text        NOT NULL CHECK (state IN ('ringing', 'joined', 'left', 'declined', 'missed')),
    joined_at     timestamptz,
    left_at       timestamptz,
    total_seconds int         NOT NULL DEFAULT 0,
    PRIMARY KEY (call_id, user_id)
);

-- call_info：通话记录消息的内容（普通消息为空）。
-- unread_for：为空照常算未读；不为空时只有数组里的人算未读（空数组 = 谁都不算）
ALTER TABLE messages ADD COLUMN call_info  jsonb;
ALTER TABLE messages ADD COLUMN unread_for uuid[];
