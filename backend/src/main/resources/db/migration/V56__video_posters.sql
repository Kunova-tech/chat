-- 视频的时长（毫秒）：上传时 ffmpeg 截封面顺便量的，相册格子右下角显示。
-- 不放进 duration_ms：那一列不为空就是语音消息
ALTER TABLE attachments ADD COLUMN video_ms integer;
