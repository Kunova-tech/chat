-- 每个人的日历设置：时区（浏览器自动报告）和工作时间（自己设）。同事的资料卡上显示「工作时间」「当地时间」。
-- 没有这一行就是默认：时区不知道，周一到周五 9:00–18:00。
-- work_days 是位掩码：周一第 0 位……周日第 6 位，31 = 周一到周五。work_start、work_end 是从零点算的分钟数。
CREATE TABLE calendar_settings (
    user_id    uuid        PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    time_zone  text,
    work_days  smallint    NOT NULL DEFAULT 31 CHECK (work_days BETWEEN 0 AND 127),
    work_start smallint    NOT NULL DEFAULT 540 CHECK (work_start BETWEEN 0 AND 1439),
    work_end   smallint    NOT NULL DEFAULT 1080 CHECK (work_end BETWEEN 1 AND 1440),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (work_end > work_start)
);
