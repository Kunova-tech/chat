-- 贴纸改版（ADR-0032）：
-- 1. 个人贴纸不再分包：每个人只有一个「收藏」，就是 owner_id 是他的那一个包（名字不显示）。
--    已有的几个包按面板里的顺序合并进最前面那个：贴纸一个包一个包排下去，同一张图只留第一次出现的那张。
-- 2. 公司贴纸：company_id 不为空、owner_id 为空的包，同一家公司的人都有，贴纸编辑和公司管理员能改。
--    published_at 为空是草稿（只有编辑和管理员看得到）；position 是公司包在面板里的顺序（编辑排的）；
--    created_by 是谁建的，人删了包还在（属于公司）。
-- 3. company_sticker_editors：管理员指定的贴纸编辑；sticker_pack_hidden：谁在自己的面板里隐藏了哪个公司包。
-- 4. 公司包谁能用：everyone 为 true 是全公司；为 false 时只有 sticker_pack_audience 里选的人、部门、团队（按当前成员算），
--    加上编辑和管理员。没选上的人看到别人发的照样能看、能收藏那一张。
-- 5. 面板不再是「加了哪些包」：user_sticker_packs 不用了，删掉。

-- 每个人留下面板最前面的包（不在面板里的按建的时间排）
CREATE TEMP TABLE keep_pack ON COMMIT DROP AS
SELECT DISTINCT ON (p.owner_id) p.owner_id, p.id
FROM sticker_packs p
LEFT JOIN user_sticker_packs u ON u.pack_id = p.id AND u.user_id = p.owner_id
ORDER BY p.owner_id, u.position NULLS LAST, p.created_at, p.id;

-- 每个人全部贴纸的新顺序；dup > 1 是前面已经有同一张图
CREATE TEMP TABLE merged ON COMMIT DROP AS
SELECT s.id, k.id AS keep_id,
       row_number() OVER (PARTITION BY p.owner_id
                          ORDER BY u.position NULLS LAST, p.created_at, p.id, s.position, s.created_at) AS pos,
       row_number() OVER (PARTITION BY p.owner_id, s.file_key
                          ORDER BY u.position NULLS LAST, p.created_at, p.id, s.position, s.created_at) AS dup
FROM stickers s
JOIN sticker_packs p ON p.id = s.pack_id
JOIN keep_pack k ON k.owner_id = p.owner_id
LEFT JOIN user_sticker_packs u ON u.pack_id = p.id AND u.user_id = p.owner_id;

DELETE FROM stickers s USING merged m WHERE s.id = m.id AND m.dup > 1;
UPDATE stickers s SET pack_id = m.keep_id, position = m.pos FROM merged m WHERE s.id = m.id;
DELETE FROM sticker_packs p WHERE NOT EXISTS (SELECT 1 FROM keep_pack k WHERE k.id = p.id);
UPDATE sticker_packs SET name = 'favorites', updated_at = now();

DROP TABLE user_sticker_packs;

ALTER TABLE sticker_packs
    ALTER COLUMN owner_id DROP NOT NULL,
    ADD COLUMN company_id   uuid REFERENCES companies (id),
    ADD COLUMN created_by   uuid REFERENCES users (id) ON DELETE SET NULL,
    ADD COLUMN published_at timestamptz,
    ADD COLUMN position     double precision,
    ADD COLUMN everyone     boolean NOT NULL DEFAULT true,
    ADD CONSTRAINT sticker_packs_owner_or_company CHECK ((owner_id IS NULL) <> (company_id IS NULL));

DROP INDEX sticker_packs_owner_idx;
-- 一个人只有一个收藏
CREATE UNIQUE INDEX sticker_packs_favorites_idx ON sticker_packs (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX sticker_packs_company_idx ON sticker_packs (company_id, position) WHERE company_id IS NOT NULL;
-- 收藏时按图片找「我是不是已经有这张」
CREATE INDEX stickers_file_idx ON stickers (file_key);

CREATE TABLE company_sticker_editors (
    user_id     uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    company_id  uuid        NOT NULL REFERENCES companies (id),
    added_by    uuid REFERENCES users (id) ON DELETE SET NULL,
    added_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX company_sticker_editors_company_idx ON company_sticker_editors (company_id);

CREATE TABLE sticker_pack_hidden (
    user_id  uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    pack_id  uuid NOT NULL REFERENCES sticker_packs (id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, pack_id)
);
CREATE INDEX sticker_pack_hidden_pack_idx ON sticker_pack_hidden (pack_id);

-- 公司包选给谁用：kind 是 user / department / team，target_id 是那个人、部门、团队的 id
-- （不加外键：人、部门、团队在别的模块；删掉了的 id 留着也不碍事，按当前成员算时对不上就不算）
CREATE TABLE sticker_pack_audience (
    pack_id    uuid        NOT NULL REFERENCES sticker_packs (id) ON DELETE CASCADE,
    kind       varchar(16) NOT NULL CHECK (kind IN ('user', 'department', 'team')),
    target_id  uuid        NOT NULL,
    PRIMARY KEY (pack_id, kind, target_id)
);
