-- 更新内容：超级管理员在「管理 → 更新内容」写，发布后每个人的「动态」里多一条，点开看全部。所有公司共用。
-- 版本号「大版本.功能.修复」三段，发布时才定；草稿没有版本号，最多一份。
CREATE TABLE release_notes (
    id           uuid PRIMARY KEY,
    major        int,
    minor        int,
    patch        int,
    -- [{tag, title, detail, titleEn, detailEn}]，按写的顺序
    items        jsonb       NOT NULL,
    -- 草稿勾了「这次是大改版」
    big          boolean     NOT NULL DEFAULT false,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    CHECK ((published_at IS NULL) = (major IS NULL)),
    CHECK ((major IS NULL) = (minor IS NULL) AND (major IS NULL) = (patch IS NULL)),
    UNIQUE (major, minor, patch)
);

CREATE UNIQUE INDEX release_notes_one_draft ON release_notes ((true)) WHERE published_at IS NULL;

ALTER TABLE activity_items DROP CONSTRAINT activity_items_kind_check;
ALTER TABLE activity_items ADD CONSTRAINT activity_items_kind_check
    CHECK (kind IN ('mention', 'reply', 'reaction', 'calendar_invite', 'team_added', 'file_shared', 'file_comment', 'release'));
ALTER TABLE activity_items ADD COLUMN release_id uuid REFERENCES release_notes (id) ON DELETE CASCADE;
