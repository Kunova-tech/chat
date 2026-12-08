-- 编辑记录：每次编辑把改之前的正文存一份，会话成员点「已编辑」能看到每一版。撤回时一起删掉。
-- written_at 是这一版正文写下的时间：原文是消息的 created_at，之后每一版是那次编辑的 edited_at。
-- 这张表之前的编辑没有记录：最早一版的 written_at 不等于消息的 created_at 时，界面上说「更早的版本没有记录」。
CREATE TABLE message_edits (
    id         bigserial   PRIMARY KEY,
    message_id uuid        NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    body       text        NOT NULL,
    written_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_edits_message ON message_edits (message_id, id);
