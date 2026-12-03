-- 冲刺 2：会话（频道、小群、私聊）和消息（ADR-0004、0005、0006）。

CREATE TABLE conversations (
    id               uuid PRIMARY KEY,
    team_id          uuid         NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    type             varchar(8)   NOT NULL CHECK (type IN ('channel', 'group', 'dm')),
    name             varchar(80),
    topic            varchar(250),
    is_private       boolean      NOT NULL DEFAULT false,
    -- 每个团队有一个默认频道，所有成员自动加入，不能退出
    is_default       boolean      NOT NULL DEFAULT false,
    -- 私聊和小群按成员去重：排好序的成员 ID 连起来。小群加过人后置空，不再参与去重
    member_key       varchar(400),
    last_seq         bigint       NOT NULL DEFAULT 0,
    last_message_at  timestamptz,
    created_by       uuid         REFERENCES users (id),
    created_at       timestamptz  NOT NULL DEFAULT now(),
    updated_at       timestamptz  NOT NULL DEFAULT now(),
    CHECK ((type = 'channel') = (name IS NOT NULL)),
    CHECK (type <> 'channel' OR member_key IS NULL)
);
CREATE UNIQUE INDEX conversations_channel_name_key ON conversations (team_id, lower(name)) WHERE type = 'channel';
CREATE UNIQUE INDEX conversations_member_key ON conversations (team_id, member_key) WHERE member_key IS NOT NULL;
CREATE UNIQUE INDEX conversations_default_key ON conversations (team_id) WHERE is_default;

CREATE TABLE conversation_members (
    conversation_id  uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    user_id          uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    team_id          uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    last_read_seq    bigint      NOT NULL DEFAULT 0,
    notify_level     varchar(8)  NOT NULL DEFAULT 'all' CHECK (notify_level IN ('all', 'mentions', 'none')),
    pinned           boolean     NOT NULL DEFAULT false,
    joined_at        timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX conversation_members_user_idx ON conversation_members (user_id, team_id);

CREATE TABLE messages (
    id               uuid PRIMARY KEY,
    team_id          uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    conversation_id  uuid        NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    seq              bigint      NOT NULL,
    sender_id        uuid        NOT NULL REFERENCES users (id),
    client_msg_id    uuid        NOT NULL,
    thread_root_id   uuid        REFERENCES messages (id),
    body             text        NOT NULL CHECK (char_length(body) <= 4000),
    edited_at        timestamptz,
    deleted_at       timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (conversation_id, seq),
    UNIQUE (sender_id, client_msg_id)
);

-- 已有的团队补一个默认频道，所有成员加入
INSERT INTO conversations (id, team_id, type, name, is_default, created_by)
SELECT gen_random_uuid(), t.id, 'channel', '综合', true, t.created_by FROM teams t;

INSERT INTO conversation_members (conversation_id, user_id, team_id)
SELECT c.id, m.user_id, m.team_id
FROM conversations c JOIN team_members m ON m.team_id = c.team_id
WHERE c.is_default;
