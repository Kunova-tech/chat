-- 免打扰改成两个互不相干的开关：每天的时段（quiet_enabled）和「哪几天全天」（quiet_days_enabled + quiet_days）。
-- 以前「周末全天」只在每天时段开着时才生效，只想周末免打扰的人做不到；而且周末固定是周六周日。
-- quiet_days 是位掩码：周一第 0 位……周日第 6 位，96 = 周六 + 周日。
ALTER TABLE notification_settings
    ADD COLUMN quiet_days_enabled boolean  NOT NULL DEFAULT false,
    ADD COLUMN quiet_days         smallint NOT NULL DEFAULT 96 CHECK (quiet_days BETWEEN 0 AND 127);

-- 以前勾了周末、总开关也开着的，换成「周六周日全天」；行为不变
UPDATE notification_settings SET quiet_days_enabled = true WHERE quiet_enabled AND quiet_weekends;

ALTER TABLE notification_settings DROP COLUMN quiet_weekends;
