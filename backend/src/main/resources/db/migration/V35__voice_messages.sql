-- 语音消息：录好的一段话当附件存，多记时长和波形。
-- duration_ms 不为空就是语音（在消息里显示成播放条，不是文件卡片）。
-- 浏览器录的 webm 没有时长信息，只能由录音的那一端量好传上来。
-- waveform：录音时取的音量，每格一个 0–9 的数字（最多 64 格），播放条上画成竖条。
ALTER TABLE attachments ADD COLUMN duration_ms integer CHECK (duration_ms IS NULL OR duration_ms > 0);
ALTER TABLE attachments ADD COLUMN waveform varchar(64);
