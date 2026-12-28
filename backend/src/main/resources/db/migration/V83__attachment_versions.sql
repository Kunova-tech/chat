-- 在聊天里编辑文件（ADR-0039）：attachments 里永远是最新一版，被换下来的旧版搬到 attachment_versions
ALTER TABLE attachments ADD COLUMN version int NOT NULL DEFAULT 1;
-- 最新这一版是谁改的、什么时候；没改过是 NULL（第一版看 uploader_id、created_at）
ALTER TABLE attachments ADD COLUMN edited_by uuid REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE attachments ADD COLUMN edited_at timestamptz;

CREATE TABLE attachment_versions (
    attachment_id uuid        NOT NULL REFERENCES attachments (id) ON DELETE CASCADE,
    number        int         NOT NULL,
    object_key    varchar(64) NOT NULL,
    size_bytes    bigint      NOT NULL,
    -- 在聊天里打开时做好的 PDF 或表格，和 attachments.preview_key 一样
    preview_key   varchar(64),
    created_by    uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL,
    PRIMARY KEY (attachment_id, number)
);

-- 清旧版时要找「哪几版被引用过」
CREATE INDEX messages_file_quote_idx ON messages (conversation_id) WHERE file_quote IS NOT NULL;
