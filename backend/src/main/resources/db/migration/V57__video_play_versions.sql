-- 视频的播放版：网页、App 上传原片，服务器在后台用 ffmpeg 转一份 720p 的 H.264 MP4，聊天里播放它；下载还是原片。
-- play_state：pending 排着队等转，done 转好了（play_key、play_size 有值），
-- skipped 不用转（本来就小、码率不高，直接播原片），failed 转不出来（也播原片）。不是视频的是 NULL
ALTER TABLE attachments ADD COLUMN play_key   varchar(64);
ALTER TABLE attachments ADD COLUMN play_size  bigint;
ALTER TABLE attachments ADD COLUMN play_state varchar(16)
    CHECK (play_state IS NULL OR play_state IN ('pending', 'done', 'skipped', 'failed'));

-- 转码排队：先上传的先转
CREATE INDEX attachments_play_pending ON attachments (created_at) WHERE play_state = 'pending';
