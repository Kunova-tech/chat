-- 私聊和小群属于整个公司，不再属于某个团队；只有频道留在团队里。
-- 团队里「访客」这个角色取消，已有的访客变成普通成员。

-- 1. 同一组人在好几个团队里各有一个私聊或小群：只留最近有消息的那个带 member_key，
--    其余的 member_key 置空（会话和消息都留着，只是不再参与去重）。
--    没发过消息的（last_message_at 为空）排在最后。
UPDATE conversations c
   SET member_key = NULL
  FROM (
        SELECT id,
               row_number() OVER (PARTITION BY member_key
                                  ORDER BY last_message_at DESC NULLS LAST, created_at DESC, id) AS rank
          FROM conversations
         WHERE team_id IS NOT NULL AND type IN ('dm', 'group') AND member_key IS NOT NULL
       ) ranked
 WHERE c.id = ranked.id AND ranked.rank > 1;

-- 2. 这些表的 team_id 可以为空（频道的行照旧有值）
ALTER TABLE conversations        ALTER COLUMN team_id DROP NOT NULL;
ALTER TABLE conversation_members ALTER COLUMN team_id DROP NOT NULL;
ALTER TABLE messages             ALTER COLUMN team_id DROP NOT NULL;
ALTER TABLE message_reactions    ALTER COLUMN team_id DROP NOT NULL;
ALTER TABLE mentions             ALTER COLUMN team_id DROP NOT NULL;
ALTER TABLE attachments          ALTER COLUMN team_id DROP NOT NULL;

-- 3. 私聊和小群及其子表的 team_id 置空
UPDATE conversation_members SET team_id = NULL
 WHERE conversation_id IN (SELECT id FROM conversations WHERE type IN ('dm', 'group'));
UPDATE messages SET team_id = NULL
 WHERE conversation_id IN (SELECT id FROM conversations WHERE type IN ('dm', 'group'));
UPDATE message_reactions SET team_id = NULL
 WHERE message_id IN (SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id
                       WHERE c.type IN ('dm', 'group'));
UPDATE mentions SET team_id = NULL
 WHERE conversation_id IN (SELECT id FROM conversations WHERE type IN ('dm', 'group'));
UPDATE attachments SET team_id = NULL
 WHERE conversation_id IN (SELECT id FROM conversations WHERE type IN ('dm', 'group'));
UPDATE conversations SET team_id = NULL WHERE type IN ('dm', 'group');

-- 4. 只有频道有团队
ALTER TABLE conversations ADD CONSTRAINT conversations_channel_team_check
    CHECK ((type = 'channel') = (team_id IS NOT NULL));

-- 5. 私聊和小群按成员去重，范围是整个公司（频道没有 member_key）
DROP INDEX conversations_member_key;
CREATE UNIQUE INDEX conversations_chat_member_key ON conversations (member_key)
    WHERE team_id IS NULL AND member_key IS NOT NULL;

-- 6. 访客取消：变成普通成员，约束里不再允许 guest
UPDATE team_members SET role = 'member' WHERE role = 'guest';
UPDATE invites SET role = 'member' WHERE role = 'guest';
ALTER TABLE team_members DROP CONSTRAINT team_members_role_check;
ALTER TABLE team_members ADD CONSTRAINT team_members_role_check CHECK (role IN ('admin', 'member'));
ALTER TABLE invites DROP CONSTRAINT invites_role_check;
ALTER TABLE invites ADD CONSTRAINT invites_role_check CHECK (role = 'member');
