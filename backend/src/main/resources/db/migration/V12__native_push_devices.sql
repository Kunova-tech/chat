-- 安卓 App 的原生推送：每台手机一个 token（谷歌 FCM 或华为推送）。
-- 同一个 token 换人登录时改到新用户名下（token UNIQUE），一台手机只收当前登录的人的通知。
CREATE TABLE native_push_devices (
    id            uuid PRIMARY KEY,
    user_id       uuid          NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider      varchar(10)   NOT NULL CHECK (provider IN ('fcm', 'hms')),
    token         varchar(4096) NOT NULL UNIQUE,
    app_version   varchar(40),
    created_at    timestamptz   NOT NULL DEFAULT now(),
    last_used_at  timestamptz
);
CREATE INDEX native_push_devices_user_idx ON native_push_devices (user_id);
