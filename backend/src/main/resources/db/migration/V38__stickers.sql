-- 自创贴纸：贴纸包、包里的贴纸、每个人加了哪些包；贴纸消息。

-- 贴纸包：谁建的谁管（改名、加删贴纸、删包），全公司的人都能看、能加到自己的面板。
-- 图标就是包里的第一张贴纸。
CREATE TABLE sticker_packs (
    id          uuid PRIMARY KEY,
    owner_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name        varchar(64) NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sticker_packs_owner_idx ON sticker_packs (owner_id);

-- 包里的贴纸。图片存在头像目录的 stickers 子目录里，file_key 是文件名（随机，PNG）。
-- 删了贴纸文件不删：已经发出去的贴纸消息还要能显示。
CREATE TABLE stickers (
    id          uuid PRIMARY KEY,
    pack_id     uuid             NOT NULL REFERENCES sticker_packs (id) ON DELETE CASCADE,
    file_key    varchar(64)      NOT NULL,
    emoji       varchar(16),
    width       integer          NOT NULL,
    height      integer          NOT NULL,
    position    double precision NOT NULL,
    created_at  timestamptz      NOT NULL DEFAULT now()
);
CREATE INDEX stickers_pack_idx ON stickers (pack_id, position);

-- 每个人的贴纸面板里有哪些包、什么顺序。自己建的包建好就加进来。
CREATE TABLE user_sticker_packs (
    user_id   uuid             NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    pack_id   uuid             NOT NULL REFERENCES sticker_packs (id) ON DELETE CASCADE,
    position  double precision NOT NULL,
    added_at  timestamptz      NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, pack_id)
);
CREATE INDEX user_sticker_packs_pack_idx ON user_sticker_packs (pack_id);

-- 贴纸消息：正文为空，sticker 存发出时贴纸的样子（id、包、图片地址、宽高、emoji），贴纸后来被删也照样显示。
ALTER TABLE messages ADD COLUMN sticker jsonb;
