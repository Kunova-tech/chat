-- 每个人自己给「团队」列表排的顺序（拖着排）。空着的按入队先后排在排过的后面。
ALTER TABLE team_members ADD COLUMN list_position integer;
