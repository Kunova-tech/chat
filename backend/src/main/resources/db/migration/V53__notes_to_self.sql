-- 「我的笔记」：跟自己聊天（像 Telegram 的收藏夹）。会话类型 self，只有自己一个成员，不属于团队；
-- member_key 就是自己的 id，所以每人最多一个（和私聊、小群共用 conversations_chat_member_key 去重）。

-- V3 建表时写在列上的约束（type IN ('channel', 'group', 'dm')），名字是自动起的：按内容找出来删掉
DO $$
DECLARE
    old_name text;
BEGIN
    FOR old_name IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'conversations'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%''dm''%'
          AND conname <> 'conversations_name_check'
    LOOP
        EXECUTE format('ALTER TABLE conversations DROP CONSTRAINT %I', old_name);
    END LOOP;
END $$;

ALTER TABLE conversations ADD CONSTRAINT conversations_type_check
    CHECK (type IN ('channel', 'group', 'dm', 'self'));

-- 名字：频道一定有，私聊和「我的笔记」没有（界面上显示固定的「我的笔记」）
ALTER TABLE conversations DROP CONSTRAINT conversations_name_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_name_check
    CHECK ((type = 'channel' AND name IS NOT NULL) OR (type = 'group') OR (type IN ('dm', 'self') AND name IS NULL));
-- 不属于团队已经由 V10 的 conversations_channel_team_check（只有频道有团队）管着
