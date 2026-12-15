-- 圆形视频消息（像 WhatsApp 的「视频消息」）：手机上按住录的一小段正方形视频，聊天里显示成一个圆。
-- 文件本身和普通视频一样（封面、时长 video_ms、播放版都照旧），只多这一个标记。
ALTER TABLE attachments ADD COLUMN round boolean NOT NULL DEFAULT false;
