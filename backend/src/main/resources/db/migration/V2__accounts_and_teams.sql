-- 冲刺 1：账号、团队、成员、邀请、隐私同意。
-- 邮箱统一存小写；所有令牌只存 SHA-256 哈希（十六进制），明文只出现在邮件和邀请链接里。

CREATE TABLE users (
    id                 uuid PRIMARY KEY,
    kind               varchar(16)  NOT NULL DEFAULT 'human' CHECK (kind IN ('human', 'bot')),
    email              varchar(254) NOT NULL UNIQUE,
    email_verified_at  timestamptz,
    password_hash      varchar(255),
    display_name       varchar(64)  NOT NULL,
    avatar_key         varchar(255),
    locale             varchar(8)   NOT NULL DEFAULT 'zh-CN' CHECK (locale IN ('zh-CN', 'en')),
    theme              varchar(8)   NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'dark', 'light')),
    created_at         timestamptz  NOT NULL DEFAULT now(),
    updated_at         timestamptz  NOT NULL DEFAULT now()
);

-- 邮箱验证和重设密码的一次性令牌
CREATE TABLE user_tokens (
    id          uuid PRIMARY KEY,
    user_id     uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    purpose     varchar(16) NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
    token_hash  varchar(64) NOT NULL UNIQUE,
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_tokens_user_idx ON user_tokens (user_id, purpose);

CREATE TABLE consents (
    id              uuid PRIMARY KEY,
    user_id         uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    policy_version  varchar(32) NOT NULL,
    accepted_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, policy_version)
);

CREATE TABLE teams (
    id          uuid PRIMARY KEY,
    name        varchar(80) NOT NULL,
    created_by  uuid        NOT NULL REFERENCES users (id),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE team_members (
    team_id    uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role       varchar(8)  NOT NULL CHECK (role IN ('admin', 'member', 'guest')),
    joined_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_members_user_idx ON team_members (user_id);

CREATE TABLE invites (
    id          uuid PRIMARY KEY,
    team_id     uuid        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    token_hash  varchar(64) NOT NULL UNIQUE,
    role        varchar(8)  NOT NULL CHECK (role IN ('member', 'guest')),
    created_by  uuid        NOT NULL REFERENCES users (id),
    expires_at  timestamptz NOT NULL,
    max_uses    integer CHECK (max_uses IS NULL OR max_uses > 0),
    used_count  integer     NOT NULL DEFAULT 0,
    revoked_at  timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invites_team_idx ON invites (team_id, created_at DESC);
