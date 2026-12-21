-- 部门的图标（一个表情，没有就画默认的楼）和负责人（2026-12 部门页改版）。
-- 负责人换到别的部门时服务器清掉这一列；删了的员工查询时不算（只认还在这个部门、能用或停用的人）
ALTER TABLE departments ADD COLUMN icon varchar(32);
ALTER TABLE departments ADD COLUMN head_id uuid REFERENCES users (id) ON DELETE SET NULL;
