-- 文件第四期（ADR-0029）：版本历史、文件评论、频道里的更新提醒开关、网盘收藏。

-- 现在这一版：第几版、谁传的、什么时候、写的说明、是不是从哪一版恢复来的。
-- versions_size 是这个文件所有旧版本加起来多大（算空间用，和旧版本一起改）
ALTER TABLE drive_items ADD COLUMN version int NOT NULL DEFAULT 1;
ALTER TABLE drive_items ADD COLUMN version_note text;
ALTER TABLE drive_items ADD COLUMN version_by uuid REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE drive_items ADD COLUMN version_at timestamptz;
ALTER TABLE drive_items ADD COLUMN restored_from int;
ALTER TABLE drive_items ADD COLUMN versions_size bigint NOT NULL DEFAULT 0;
UPDATE drive_items SET version_by = created_by, version_at = created_at WHERE NOT folder;

-- 旧版本：传了新版本后，原来那一版搬到这里。replaced_at 是被换下来的时间，90 天后自动删
CREATE TABLE drive_versions (
    id            uuid PRIMARY KEY,
    item_id       uuid        NOT NULL REFERENCES drive_items (id) ON DELETE CASCADE,
    number        int         NOT NULL,
    object_key    text        NOT NULL,
    thumb_key     text,
    preview_key   text,
    mime_type     text,
    size          bigint      NOT NULL,
    width         int,
    height        int,
    note          text,
    restored_from int,
    created_by    uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at    timestamptz NOT NULL,
    replaced_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (item_id, number)
);
CREATE INDEX drive_versions_replaced ON drive_versions (replaced_at);

-- 文件评论：parent_id 不为空是回复（只有一层）；page 是对着第几页（可以为空）；version 是写的时候是第几版
CREATE TABLE drive_comments (
    id          uuid PRIMARY KEY,
    item_id     uuid        NOT NULL REFERENCES drive_items (id) ON DELETE CASCADE,
    parent_id   uuid        REFERENCES drive_comments (id) ON DELETE CASCADE,
    author_id   uuid        REFERENCES users (id) ON DELETE SET NULL,
    body        text        NOT NULL,
    mentions    uuid[]      NOT NULL DEFAULT '{}',
    page        int,
    version     int,
    resolved_at timestamptz,
    resolved_by uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX drive_comments_item ON drive_comments (item_id, created_at);
CREATE INDEX drive_comments_parent ON drive_comments (parent_id) WHERE parent_id IS NOT NULL;

-- 网盘和频道文件的收藏（聊天里的附件收藏在 file_stars）
CREATE TABLE drive_stars (
    user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    item_id    uuid        NOT NULL REFERENCES drive_items (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_id)
);
CREATE INDEX drive_stars_item ON drive_stars (item_id);

-- 频道里的「文件更新提醒」关掉了的频道（没有这一行就是开着）
CREATE TABLE drive_channel_settings (
    channel_id uuid    PRIMARY KEY REFERENCES conversations (id) ON DELETE CASCADE,
    notices    boolean NOT NULL
);

-- 「动态」里多一种：有人在文件评论里 @ 了你，或者回复了你的评论
ALTER TABLE activity_items DROP CONSTRAINT activity_items_kind_check;
ALTER TABLE activity_items ADD CONSTRAINT activity_items_kind_check
    CHECK (kind IN ('mention', 'reply', 'reaction', 'calendar_invite', 'team_added', 'file_shared', 'file_comment'));
