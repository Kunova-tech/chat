-- 日报提醒的时间每个部门自己定（按收提醒的人自己的时区），默认还是 17:30
ALTER TABLE department_channels ADD COLUMN daily_report_at time NOT NULL DEFAULT '17:30';
