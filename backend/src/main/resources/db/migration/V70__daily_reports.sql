-- 日报：部门频道上的开关（工作日 17:30 提醒部门里的人去频道里写日报），和每个人今天提醒过没有（按他自己的时区的日期）
ALTER TABLE department_channels ADD COLUMN daily_report boolean NOT NULL DEFAULT false;

CREATE TABLE daily_report_sent (
    user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    sent_on date NOT NULL
);
