-- 频道改成每个频道各自拉人（ADR-0019 补充）：页面上不再建「标准」频道，
-- V36 之后建的标准频道（默认频道以外）也改成私密频道，里面的人不变（当时团队全员都在里面）
UPDATE conversations SET is_private = true WHERE type = 'channel' AND NOT is_default AND NOT is_private;
