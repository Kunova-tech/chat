-- 分片上传：大文件切成小块，一块一个请求传（每个请求都在代理的 60 秒内传完）。
-- 传到一半的内容在文件目录的 .uploads/<id> 里，这里记是谁的、文件名、一共多大、已经收到多少。
-- 传完后由「发到会话」「传到网盘」的接口拿走；24 小时没动静的连同内容一起删（FileMaintenance）
CREATE TABLE upload_sessions (
    id         uuid PRIMARY KEY,
    user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    file_name  text        NOT NULL,
    size       bigint      NOT NULL,
    received   bigint      NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX upload_sessions_user ON upload_sessions (user_id);
CREATE INDEX upload_sessions_updated ON upload_sessions (updated_at);
