-- 第一次有人真正进了 LiveKit 房间的时间（LiveKit 的 webhook 来过 participant_joined）。
-- 开始 60 秒后还是空的通话说明谁都没连上，后台清理会把它结束。
ALTER TABLE calls ADD COLUMN room_joined_at timestamptz;
