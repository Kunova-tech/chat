-- 网盘里视频的播放版（和 V57 的聊天附件一样）：存的是原片，服务器在后台转一份 720p 的 MP4，网盘里预览时播放它；下载还是原片。
-- 只对现在这一版：传了新版本、恢复旧版本时清掉重新转，旧版本看的是原片。play_state 的意思见 V57
ALTER TABLE drive_items ADD COLUMN play_key   varchar(64);
ALTER TABLE drive_items ADD COLUMN play_size  bigint;
ALTER TABLE drive_items ADD COLUMN play_state varchar(16)
    CHECK (play_state IS NULL OR play_state IN ('pending', 'done', 'skipped', 'failed'));

CREATE INDEX drive_items_play_pending ON drive_items (updated_at) WHERE play_state = 'pending';
