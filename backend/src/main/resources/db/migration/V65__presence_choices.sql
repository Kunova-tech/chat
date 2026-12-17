-- 自己设的在线状态（像 Teams）：忙碌、请勿打扰、马上回来、显示为离开、显示为离线。
-- 没有记录就是「有空」：按有没有在用自动算在线 / 离开。连着的时候才显示设的状态，一个连接都没有照样是离线。
-- 请勿打扰也让消息通知、来电响铃静音（经 QuietStatus）。
CREATE TABLE presence_choices (
    user_id     uuid        PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    status      varchar(10) NOT NULL CHECK (status IN ('busy', 'dnd', 'brb', 'away', 'offline')),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
