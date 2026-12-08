-- 频道改成 Teams 的两种：标准频道（团队全员都在，新进团队的人自动加进来）和私密频道（只有被拉进来的人）。
-- 以前除默认频道外的公开频道是「自己点加入」的，里面只有一部分人：改成私密频道，成员不变，
-- 这样没进去的人不会突然看到它。默认频道还是标准频道。
UPDATE conversations SET is_private = true
WHERE type = 'channel' AND NOT is_default AND NOT is_private;
