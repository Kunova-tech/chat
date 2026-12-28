-- 点开视频出画面慢（iPhone 最明显）：以前发的视频没有播放版，放的是几十、几百 MB 的原片；
-- 「不用转」的里面有的目录（moov）在文件最后，现在会搬一份目录在最前面的（VideoPlays）。
-- 都排进队，后台一个个补做；本来就好的看一眼又标回 skipped，不重新编码。
UPDATE attachments SET play_state = 'pending'
WHERE (play_state IS NULL OR play_state = 'skipped')
  AND message_id IS NOT NULL
  AND mime_type LIKE 'video/%';

UPDATE drive_items SET play_state = 'pending'
WHERE (play_state IS NULL OR play_state = 'skipped')
  AND NOT folder
  AND mime_type LIKE 'video/%';
