-- 「最近」手动排的顺序（只对自己）：为空就是没排过，按时间排在手动排过的前面
ALTER TABLE conversation_members ADD COLUMN recent_position double precision;
