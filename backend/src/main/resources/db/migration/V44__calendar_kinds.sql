-- 日历里除了事件，还有任务、外出、专注时间、工作地点、生日（像谷歌日历「+」里的几种）。都存在 calendar_events 里，用 kind 分开。
-- 任务、生日只有自己看得到（没有参加人、不属于会话）；外出、专注时间算忙碌，资料卡上显示；工作地点在资料卡上显示「今天在家办公」。

ALTER TABLE calendar_events
    ADD COLUMN kind text NOT NULL DEFAULT 'event'
        CHECK (kind IN ('event', 'task', 'out_of_office', 'focus', 'working_location', 'birthday')),
    -- 外出、专注时间：这段时间里收到的邀请自动回「不参加」，附上 decline_message
    ADD COLUMN auto_decline boolean NOT NULL DEFAULT false,
    ADD COLUMN decline_message text NOT NULL DEFAULT '' CHECK (char_length(decline_message) <= 500),
    -- 专注时间：这段时间不推送消息通知
    ADD COLUMN mute_notifications boolean NOT NULL DEFAULT false,
    -- 工作地点：office / home / other（other 时 location_name 是自己写的地点）
    ADD COLUMN location_kind text CHECK (location_kind IN ('office', 'home', 'other')),
    ADD COLUMN location_name text NOT NULL DEFAULT '' CHECK (char_length(location_name) <= 100);

-- 生日每年重复
ALTER TABLE calendar_events DROP CONSTRAINT calendar_events_recurrence_check;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_recurrence_check
    CHECK (recurrence IN ('none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'));

-- 外出可以比一般的事件长（放三个星期的假）：最长 14 天的限制在服务里按种类查，这里不管

CREATE INDEX calendar_events_organizer_kind ON calendar_events (organizer_id, kind) WHERE kind <> 'event';

-- 任务打勾：重复的任务每一次分开记（今天做完不影响明天那次）。occurrence_start 是那一次的开始时间
CREATE TABLE calendar_task_done (
    event_id         uuid        NOT NULL REFERENCES calendar_events (id) ON DELETE CASCADE,
    occurrence_start timestamptz NOT NULL,
    done_at          timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, occurrence_start)
);

-- 自动拒绝时附上的话（「外出中，12月20日回来」），给组织者看。自己手动回复时清掉
ALTER TABLE calendar_attendees ADD COLUMN comment text CHECK (char_length(comment) <= 500);
