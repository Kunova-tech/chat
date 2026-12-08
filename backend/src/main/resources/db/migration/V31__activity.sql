-- 动态：和我有关的事（被 @、被回复、消息被点表情、被邀请参加日历事件、被加进团队）。
-- 不存消息正文和事件标题：列表按 message_id / event_id 现查，消息改了、撤回了显示最新的（docs/superpowers/specs/2026-12-08-activity-feed-design.md）。
-- 消息、会话、团队、事件删了，条目跟着删（外键 ON DELETE CASCADE）；发起的人账号没了，条目留着、actor_id 变空。

CREATE TABLE activity_items (
    id              uuid PRIMARY KEY,
    user_id         uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind            text        NOT NULL CHECK (kind IN ('mention', 'reply', 'reaction', 'calendar_invite', 'team_added')),
    actor_id        uuid        REFERENCES users (id) ON DELETE SET NULL,
    conversation_id uuid        REFERENCES conversations (id) ON DELETE CASCADE,
    team_id         uuid        REFERENCES teams (id) ON DELETE CASCADE,
    message_id      uuid        REFERENCES messages (id) ON DELETE CASCADE,
    -- 那条消息在会话里的号：读到这个位置自动算已读时，不用再去查消息表
    message_seq     bigint,
    emoji           varchar(16),
    event_id        uuid        REFERENCES calendar_events (id) ON DELETE CASCADE,
    created_at      timestamptz NOT NULL DEFAULT now(),
    read_at         timestamptz
);

CREATE INDEX activity_items_user_created ON activity_items (user_id, created_at DESC, id DESC);
-- 读到某个位置时，找这个会话里没读的 @ 和回复
CREATE INDEX activity_items_unread_conversation ON activity_items (user_id, conversation_id)
    WHERE read_at IS NULL AND conversation_id IS NOT NULL;
-- 同一个人对同一条消息点表情，只留最新的一条
CREATE UNIQUE INDEX activity_items_one_reaction ON activity_items (user_id, message_id, actor_id)
    WHERE kind = 'reaction';
