-- 日报提醒记下这次是按几点提醒的：部门改了提醒时间，当天按新时间再提醒一次（只改开关、时间没变还是一天一次）。
ALTER TABLE daily_report_sent ADD COLUMN sent_for time;

-- 今天已经提醒过的人记成部门现在的时间，上线时不会因为这一列是空的再提醒一遍
UPDATE daily_report_sent s
   SET sent_for = dc.daily_report_at
  FROM users u
  JOIN department_channels dc ON dc.department_id = u.department_id
 WHERE u.id = s.user_id;
