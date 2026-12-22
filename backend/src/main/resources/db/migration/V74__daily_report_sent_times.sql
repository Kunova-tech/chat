-- 日报提醒记下这一天已经按哪几个时间提醒过：部门把时间改走又改回来，提醒过的时间不再提醒一遍。
-- 以前只记最后一次的时间（sent_for），改回去就认不出来。
ALTER TABLE daily_report_sent ADD COLUMN sent_times time[] NOT NULL DEFAULT '{}';

UPDATE daily_report_sent SET sent_times = ARRAY[sent_for] WHERE sent_for IS NOT NULL;
