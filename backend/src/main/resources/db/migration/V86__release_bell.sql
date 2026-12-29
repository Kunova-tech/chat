-- 更新内容改成一篇一篇写（标题、列表小标题、正文、结束语，中文和英文），从「动态」搬到竖栏下面的铃铛里，每个人自己记读没读。
-- content：{title, section, body, closing, titleEn, sectionEn, bodyEn, closingEn}，正文是只有几种标签的 HTML（前端 releases/richText.tsx）。
-- level：这一版的号加哪一段，big / feature / fix（发布过的不看）。
ALTER TABLE release_notes ADD COLUMN content jsonb;
ALTER TABLE release_notes ADD COLUMN level text NOT NULL DEFAULT 'feature' CHECK (level IN ('big', 'feature', 'fix'));
ALTER TABLE release_notes ADD COLUMN published_by uuid REFERENCES users (id) ON DELETE SET NULL;
-- items、big 不用了，留着原来的内容
ALTER TABLE release_notes ALTER COLUMN items DROP NOT NULL;

-- 以前一条条的「新增 / 优化 / 修复」拼成正文：每种一个标题，下面一个列表，标题加粗、说明换一行
CREATE FUNCTION pg_temp.esc(value text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT replace(replace(replace(value, '&', '&amp;'), '<', '&lt;'), '>', '&gt;') $$;

CREATE FUNCTION pg_temp.body_of(items jsonb, english boolean) RETURNS text LANGUAGE sql IMMUTABLE AS
$$
    SELECT string_agg('<h3>' || heading || '</h3><ul>' || lines || '</ul>', '' ORDER BY place)
      FROM (
        SELECT g.place, CASE WHEN english THEN g.en ELSE g.zh END AS heading,
               string_agg('<li><b>' || pg_temp.esc(w.title) || '</b>'
                   || coalesce('<br>' || pg_temp.esc(w.detail), '') || '</li>', '' ORDER BY i.n) AS lines
          FROM (VALUES (1, 'new', '新增', 'New'), (2, 'better', '优化', 'Improved'), (3, 'fixed', '修复', 'Fixed'))
               AS g (place, tag, zh, en)
          JOIN jsonb_array_elements(items) WITH ORDINALITY AS i (item, n) ON i.item ->> 'tag' = g.tag
          CROSS JOIN LATERAL (
            SELECT CASE WHEN english AND i.item ->> 'titleEn' IS NOT NULL THEN i.item ->> 'titleEn'
                        ELSE coalesce(i.item ->> 'title', '') END AS title,
                   CASE WHEN english AND i.item ->> 'titleEn' IS NOT NULL THEN i.item ->> 'detailEn'
                        ELSE i.item ->> 'detail' END AS detail) AS w
         GROUP BY g.place, g.zh, g.en) AS groups
$$;

UPDATE release_notes SET
    content = jsonb_build_object(
        'title', '系统更新通知', 'section', NULL, 'body', pg_temp.body_of(items, false), 'closing', NULL,
        'titleEn', CASE WHEN jsonb_path_exists(items, '$[*].titleEn ? (@ != null)') THEN 'What’s new in Chat' END,
        'sectionEn', NULL,
        'bodyEn', CASE WHEN jsonb_path_exists(items, '$[*].titleEn ? (@ != null)') THEN pg_temp.body_of(items, true) END,
        'closingEn', NULL),
    level = CASE WHEN big THEN 'big' WHEN jsonb_path_exists(items, '$[*] ? (@.tag == "new")') THEN 'feature' ELSE 'fix' END;

ALTER TABLE release_notes ALTER COLUMN content SET NOT NULL;

-- 谁读了哪一版。建号之前发的不算没读（查的时候看 users.created_at）
CREATE TABLE release_reads (
    user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    release_id uuid        NOT NULL REFERENCES release_notes (id) ON DELETE CASCADE,
    read_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, release_id)
);
CREATE INDEX release_reads_release ON release_reads (release_id);

-- 在「动态」里读过的照样算读过；「动态」里不再有更新内容（activity_items.release_id 不用了）
INSERT INTO release_reads (user_id, release_id, read_at)
SELECT user_id, release_id, min(read_at) FROM activity_items
 WHERE release_id IS NOT NULL AND read_at IS NOT NULL GROUP BY user_id, release_id;
DELETE FROM activity_items WHERE kind = 'release';
