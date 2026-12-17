-- 链接预览（发链接时气泡里的卡片）。按网址缓存服务器抓到的网页信息（标题、简介、网站名、缩小过的图），
-- 不分公司：都是公开网页上的东西。ok = false 表示抓过但拿不到（网站不让抓、超时、没有标题），过一阵再试
CREATE TABLE link_previews (
    url          text PRIMARY KEY,
    ok           boolean     NOT NULL,
    title        text,
    description  text,
    site_name    text,
    -- 图片每抓一次换一个 id，浏览器可以一直缓存
    image_id     uuid UNIQUE,
    image        bytea,
    image_type   text,
    image_width  int,
    image_height int,
    fetched_at   timestamptz NOT NULL DEFAULT now()
);

-- 消息带哪个网址的卡片。link_preview = false：发的人点了 ×，这条不要卡片（编辑时也不再加）
ALTER TABLE messages ADD COLUMN link_preview boolean NOT NULL DEFAULT true;
ALTER TABLE messages ADD COLUMN preview_url text;

-- 抓完时找最近带这个网址、还在等卡片的消息
CREATE INDEX messages_preview_url ON messages (preview_url, created_at) WHERE preview_url IS NOT NULL;
