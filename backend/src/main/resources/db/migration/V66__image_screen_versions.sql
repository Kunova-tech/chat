-- 图片的屏幕版（ImageViews）：聊天里点开大图时看一份最长边 2560 的 JPEG，原图留着下载、放大细看。
-- 和视频的播放版共用 play_key / play_size / play_state（V57）。以前发的 JPEG、PNG（512 KB 以上）排进队，后台一张张补做。
UPDATE attachments SET play_state = 'pending'
WHERE play_state IS NULL
  AND message_id IS NOT NULL
  AND mime_type IN ('image/jpeg', 'image/png')
  AND size_bytes >= 524288;
