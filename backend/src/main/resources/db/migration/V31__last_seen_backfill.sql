-- 最后在线时间上线前没有记录，资料卡只能写「离线」。先用能找到的痕迹补一个大概的时间：
-- 最后登录和最后发消息里晚的那个（真正的最后在线只会更晚）。已经有记录的人不动；以后下线时换成准确的时间
INSERT INTO last_seen (user_id, seen_at)
SELECT u.id, GREATEST(u.last_sign_in_at, m.last_sent)
FROM users u
LEFT JOIN (SELECT sender_id, max(created_at) AS last_sent FROM messages GROUP BY sender_id) m ON m.sender_id = u.id
WHERE GREATEST(u.last_sign_in_at, m.last_sent) IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;
