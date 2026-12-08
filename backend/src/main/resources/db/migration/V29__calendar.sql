-- 日历：calendar_events 是一个事件（重复的事件只存一行，看的时候按时区展开），calendar_attendees 是回复和明确邀请的人。
-- 时间存 UTC；time_zone 是浏览器的时区名（重复事件、全天事件按它算）。

CREATE TABLE calendar_events (
    id               uuid PRIMARY KEY,
    organizer_id     uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title            text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    notes            text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 4000),
    starts_at        timestamptz NOT NULL,
    ends_at          timestamptz NOT NULL CHECK (ends_at > starts_at),
    all_day          boolean     NOT NULL DEFAULT false,
    time_zone        text        NOT NULL,
    recurrence       text        NOT NULL DEFAULT 'none'
                         CHECK (recurrence IN ('none', 'daily', 'weekdays', 'weekly', 'monthly')),
    -- 为空不提醒；0 是准时；其余是提前多少分钟
    reminder_minutes int         CHECK (reminder_minutes IN (0, 5, 15, 30, 60, 1440)),
    online           boolean     NOT NULL DEFAULT false,
    -- 这个事件是给哪个频道、聊天的：里面的成员都看得到；会话删了事件留着，只是不再关联
    conversation_id  uuid        REFERENCES conversations (id) ON DELETE SET NULL,
    -- 下一次要提醒的时间（为空 = 没有了）；定时任务按它找到点的事件
    next_reminder_at timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX calendar_events_organizer ON calendar_events (organizer_id);
CREATE INDEX calendar_events_conversation ON calendar_events (conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX calendar_events_starts ON calendar_events (starts_at);
CREATE INDEX calendar_events_next_reminder ON calendar_events (next_reminder_at) WHERE next_reminder_at IS NOT NULL;

-- invited：组织者明确邀请的人；false 是会话成员自己回复时插入的（组织者改邀请名单时不动它们）
CREATE TABLE calendar_attendees (
    event_id uuid    NOT NULL REFERENCES calendar_events (id) ON DELETE CASCADE,
    user_id  uuid    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    response text    NOT NULL DEFAULT 'pending' CHECK (response IN ('pending', 'accepted', 'declined')),
    invited  boolean NOT NULL DEFAULT true,
    PRIMARY KEY (event_id, user_id)
);

CREATE INDEX calendar_attendees_user ON calendar_attendees (user_id);
