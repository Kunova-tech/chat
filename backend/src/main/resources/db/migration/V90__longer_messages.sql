-- 一条消息最多 20000 个字（以前 4000）：一次贴几篇文案会超。和 ConversationDtos.MAX_BODY、前端 chat/messageLimit.ts 一起改
ALTER TABLE messages DROP CONSTRAINT messages_body_check;
ALTER TABLE messages ADD CONSTRAINT messages_body_check CHECK (char_length(body) <= 20000);
