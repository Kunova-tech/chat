-- 频道的话题（像 Telegram 群里的话题）：频道下面分出来的子会话，type 还是 channel，parent_id 指向所属频道。
-- 话题的成员就是频道的成员（加人、移人、进团队、出团队时跟着频道一起改）；is_private 和频道一样。
-- 话题只挂在频道下面一层，不能再开话题。删频道时话题一起删。
-- topic_icon：话题的图标，一个表情（和加表情能选的一样），空就是默认的 #。
-- closed：关闭的话题只有能管它的人能发言，消息都留着。
-- topic_policy（只对频道有用）：everyone 频道里谁都能开话题，managers 只有能管这个频道的人能开。
ALTER TABLE conversations
    ADD COLUMN parent_id uuid REFERENCES conversations (id) ON DELETE CASCADE,
    ADD COLUMN topic_icon varchar(32),
    ADD COLUMN closed boolean NOT NULL DEFAULT false,
    ADD COLUMN topic_policy varchar(8) NOT NULL DEFAULT 'everyone' CHECK (topic_policy IN ('everyone', 'managers')),
    ADD CONSTRAINT conversations_topic_is_channel CHECK (parent_id IS NULL OR (type = 'channel' AND NOT is_default));

-- 频道名在团队里不能重名；话题名只在同一个频道里不能重名（可以和别的频道、别的频道的话题同名）
DROP INDEX conversations_channel_name_key;
CREATE UNIQUE INDEX conversations_channel_name_key ON conversations (team_id, lower(name))
    WHERE type = 'channel' AND parent_id IS NULL;
CREATE UNIQUE INDEX conversations_topic_name_key ON conversations (parent_id, lower(name))
    WHERE parent_id IS NOT NULL;
