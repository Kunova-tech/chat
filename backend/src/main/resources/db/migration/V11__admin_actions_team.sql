-- 管理操作记录加一列团队 id：管理员建、改名、删团队、管团队成员也记下来。
-- 不加外键：团队删了，记录还要留着。
ALTER TABLE admin_actions ADD COLUMN team_id uuid;
