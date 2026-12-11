-- 文件第三期（ADR-0028）：每个频道一个共享文件库，放在网盘同一张表里；预览转好的 PDF；最近打开。

-- 频道文件库里的一项：channel_id 是频道，owner_id 为空（不算任何人的个人空间，算团队空间）。
-- 个人网盘的还是 owner_id 有值、channel_id 为空。两样只能有一样
ALTER TABLE drive_items ALTER COLUMN owner_id DROP NOT NULL;
ALTER TABLE drive_items ADD COLUMN channel_id uuid REFERENCES conversations (id) ON DELETE CASCADE;
ALTER TABLE drive_items ADD CONSTRAINT drive_items_one_space CHECK ((owner_id IS NULL) <> (channel_id IS NULL));
-- 谁删的：频道里的文件删了进删的人的回收站（个人网盘的进主人的，这一列只是记一下）
ALTER TABLE drive_items ADD COLUMN deleted_by uuid REFERENCES users (id) ON DELETE SET NULL;
-- Word、Excel、PPT 转成的 PDF（第一次预览时转，存起来下次直接用）
ALTER TABLE drive_items ADD COLUMN preview_key text;

-- 名字不重复改成按「空间」算：个人的按主人，频道的按频道
DROP INDEX drive_items_name;
CREATE UNIQUE INDEX drive_items_name ON drive_items
    (coalesce(owner_id, channel_id), coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name))
    WHERE deleted_at IS NULL;
CREATE INDEX drive_items_channel ON drive_items (channel_id) WHERE channel_id IS NOT NULL;
CREATE INDEX drive_items_deleted_by ON drive_items (deleted_by) WHERE deleted_at IS NOT NULL;

-- 管理员给某个团队调过的空间；没有这一行就用默认值（chat.drive.default-team-quota，20 GB）
CREATE TABLE drive_team_quotas (
    team_id uuid   PRIMARY KEY REFERENCES teams (id) ON DELETE CASCADE,
    bytes   bigint NOT NULL CHECK (bytes >= 0)
);

-- 最近打开：每人每个文件记最后一次，「文件」首页列出来
CREATE TABLE drive_opens (
    user_id   uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    item_id   uuid        NOT NULL REFERENCES drive_items (id) ON DELETE CASCADE,
    opened_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_id)
);
CREATE INDEX drive_opens_recent ON drive_opens (user_id, opened_at DESC);
