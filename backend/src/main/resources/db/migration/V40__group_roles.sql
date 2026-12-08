-- 小群（群组）有群主和管理员（ADR-0019 补充：员工自己建的群组）。
-- owner_id：群主，只对小群有值；私聊、频道是 NULL。群主退群时自动转给管理员或最早进群的人。
-- manage_policy：谁能改群名、群图标、拉人：everyone 群里所有人（默认，和以前一样），admins 只有群主和管理员。
ALTER TABLE conversations ADD COLUMN owner_id uuid REFERENCES users (id);
ALTER TABLE conversations ADD COLUMN manage_policy varchar(16) NOT NULL DEFAULT 'everyone'
    CHECK (manage_policy IN ('everyone', 'admins'));

-- 群管理员：群主指定的成员，能踢普通成员、改锁定设置。退群或被移出时成员行删掉，管理员身份一起没了。
ALTER TABLE conversation_members ADD COLUMN group_admin boolean NOT NULL DEFAULT false;

-- 已有的小群：群主是建群的人；建群的人已经不在群里了，就是最早进群（还在群里）的人。没人的群留空。
UPDATE conversations c SET owner_id = coalesce(
    (SELECT m.user_id FROM conversation_members m WHERE m.conversation_id = c.id AND m.user_id = c.created_by),
    (SELECT m.user_id FROM conversation_members m WHERE m.conversation_id = c.id ORDER BY m.joined_at, m.user_id LIMIT 1))
WHERE c.type = 'group';
