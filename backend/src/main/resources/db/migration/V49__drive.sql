-- 个人网盘（ADR-0027）：每人自己的文件夹和文件，可以分享给同事、部门、团队；删掉的先进回收站，30 天后自动永久删除。

-- 文件夹和文件放在一棵树里。owner_id 是这棵树的主人（空间算在他头上）；分享的文件夹里别人传的文件，
-- owner_id 还是文件夹的主人，created_by 是传的人。
-- 回收站：只在删掉的那一项上记 deleted_at，里面的东西跟着它藏起来（恢复时一起回来）。
CREATE TABLE drive_items (
    id          uuid PRIMARY KEY,
    owner_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    parent_id   uuid        REFERENCES drive_items (id) ON DELETE CASCADE,
    folder      boolean     NOT NULL,
    name        text        NOT NULL,
    -- 文件内容在存储里的 key（文件夹为空），和附件一样由服务器生成
    object_key  text,
    thumb_key   text,
    mime_type   text,
    size        bigint      NOT NULL DEFAULT 0,
    width       int,
    height      int,
    created_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
    updated_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    deleted_at  timestamptz,
    CHECK (folder = (object_key IS NULL))
);

-- 同一个文件夹里名字不重复（不分大小写）；回收站里的不算
CREATE UNIQUE INDEX drive_items_name ON drive_items
    (owner_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name))
    WHERE deleted_at IS NULL;
CREATE INDEX drive_items_parent ON drive_items (parent_id);
CREATE INDEX drive_items_owner ON drive_items (owner_id) WHERE parent_id IS NULL;
CREATE INDEX drive_items_trash ON drive_items (deleted_at) WHERE deleted_at IS NOT NULL;

-- 分享：给一个人、一个部门或一个团队，可以查看或可以编辑。分享文件夹等于里面的东西都分享了
CREATE TABLE drive_shares (
    item_id        uuid        NOT NULL REFERENCES drive_items (id) ON DELETE CASCADE,
    principal_type text        NOT NULL CHECK (principal_type IN ('user', 'department', 'team')),
    principal_id   uuid        NOT NULL,
    role           text        NOT NULL CHECK (role IN ('viewer', 'editor')),
    shared_by      uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (item_id, principal_type, principal_id)
);
CREATE INDEX drive_shares_principal ON drive_shares (principal_type, principal_id);

-- 管理员给某个人调过的空间；没有这一行就用默认值（chat.drive.default-quota，5 GB）
CREATE TABLE drive_quotas (
    user_id uuid   PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    bytes   bigint NOT NULL CHECK (bytes >= 0)
);

-- 「动态」里多一种：有人把网盘里的文件分享给你
ALTER TABLE activity_items DROP CONSTRAINT activity_items_kind_check;
ALTER TABLE activity_items ADD CONSTRAINT activity_items_kind_check
    CHECK (kind IN ('mention', 'reply', 'reaction', 'calendar_invite', 'team_added', 'file_shared'));
ALTER TABLE activity_items ADD COLUMN drive_item_id uuid REFERENCES drive_items (id) ON DELETE CASCADE;
