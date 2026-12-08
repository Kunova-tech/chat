-- 最后在线时间：一个人最后一个连接断开（变成离线）的时刻，资料卡上显示「最后在线 5 分钟前」。
-- 没有记录（功能上线后还没下线过）就只显示「离线」
CREATE TABLE last_seen (
    user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    seen_at timestamptz NOT NULL
);
