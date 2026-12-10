-- 「文件」页（聊天和频道里发过的文件汇总在一处）：每个人自己收藏的文件。
-- 文件被撤回（附件删掉）或人被删时跟着删
CREATE TABLE file_stars (
    user_id        uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    attachment_id  uuid        NOT NULL REFERENCES attachments (id) ON DELETE CASCADE,
    created_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, attachment_id)
);
CREATE INDEX file_stars_attachment_idx ON file_stars (attachment_id);

-- 「文件」页按「我所在的会话」找文件：从会话找到它里面发出去的附件
CREATE INDEX attachments_conversation_idx ON attachments (conversation_id, created_at) WHERE message_id IS NOT NULL;
