-- 小群可以改名，改名时在聊天里留一条系统消息。
-- system_event：系统消息的内容，普通消息为空。改名是 {"type":"renamed","name":"项目组"}，清除名字时 name 为 null。
ALTER TABLE messages ADD COLUMN system_event jsonb;

-- 以前只有频道有名字（「频道有名字」和「type 是 channel」必须同时成立）；
-- 现在小群也可以有名字，约束放宽成：频道一定有名字，私聊不会有。
DO $$
DECLARE
    old_name text;
BEGIN
    SELECT conname INTO old_name FROM pg_constraint
    WHERE conrelid = 'conversations'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%name IS NOT NULL%';
    IF old_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE conversations DROP CONSTRAINT %I', old_name);
    END IF;
END $$;

ALTER TABLE conversations ADD CONSTRAINT conversations_name_check
    CHECK ((type = 'channel' AND name IS NOT NULL) OR (type = 'group') OR (type = 'dm' AND name IS NULL));
