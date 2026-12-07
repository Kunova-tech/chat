-- 频道设置：公告模式。everyone：谁都能发消息；leaders：只有负责人（团队角色 admin，或在团队里的公司管理员）能发。
-- 私聊和小群一直是 everyone。频道说明用已有的 topic 列。
ALTER TABLE conversations ADD COLUMN post_policy varchar(16) NOT NULL DEFAULT 'everyone'
    CHECK (post_policy IN ('everyone', 'leaders'));
