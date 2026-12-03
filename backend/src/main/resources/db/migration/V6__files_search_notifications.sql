-- 冲刺 4：附件、消息搜索、浏览器推送和免打扰。

-- 附件：先上传（message_id 为空），发消息时再挂到消息上。24 小时还没挂上的由定时任务删掉。
-- 文件内容在 FileStorage 里（VPS 硬盘，ADR-0008），这里只存 key 和元数据。
CREATE TABLE attachments (
    id               uuid PRIMARY KEY,
    team_id          uuid         NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
    conversation_id  uuid         NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    message_id       uuid         REFERENCES messages (id) ON DELETE CASCADE,
    uploader_id      uuid         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    object_key       varchar(64)  NOT NULL,
    thumb_key        varchar(64),
    file_name        varchar(255) NOT NULL,
    mime_type        varchar(127) NOT NULL,
    size_bytes       bigint       NOT NULL CHECK (size_bytes >= 0),
    width            integer,
    height           integer,
    position         smallint     NOT NULL DEFAULT 0,
    created_at       timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX attachments_message_idx ON attachments (message_id, position) WHERE message_id IS NOT NULL;
CREATE INDEX attachments_unclaimed_idx ON attachments (created_at) WHERE message_id IS NULL;

-- 搜索：pg_trgm 的 GIN 索引让 ILIKE '%词%' 不用全表扫（ADR 见 docs/architecture.md「搜索」）
CREATE INDEX messages_body_trgm ON messages USING gin (body gin_trgm_ops) WHERE deleted_at IS NULL;
CREATE INDEX attachments_name_trgm ON attachments USING gin (file_name gin_trgm_ops) WHERE message_id IS NOT NULL;

-- 浏览器推送订阅：每台设备（浏览器）一条。推送服务说订阅已失效（404 / 410）时删掉
CREATE TABLE push_subscriptions (
    id            uuid PRIMARY KEY,
    user_id       uuid          NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    endpoint      varchar(1000) NOT NULL UNIQUE,
    p256dh        varchar(200)  NOT NULL,
    auth          varchar(100)  NOT NULL,
    created_at    timestamptz   NOT NULL DEFAULT now(),
    last_used_at  timestamptz
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);

-- 免打扰：每天 quiet_from 到 quiet_to（可以跨午夜），按用户自己的时区算；可选周末全天
CREATE TABLE notification_settings (
    user_id         uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    quiet_enabled   boolean     NOT NULL DEFAULT false,
    quiet_from      time        NOT NULL DEFAULT '22:00',
    quiet_to        time        NOT NULL DEFAULT '08:00',
    quiet_weekends  boolean     NOT NULL DEFAULT false,
    time_zone       varchar(64) NOT NULL DEFAULT 'Asia/Shanghai',
    updated_at      timestamptz NOT NULL DEFAULT now()
);
