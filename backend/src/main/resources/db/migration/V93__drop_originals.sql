-- 照 Telegram 那样，聊天里的图片、视频默认只留压缩版（ADR-0045）：压缩版（play_*，V57、V66）做好 7 天后，原片换成它。
-- 发的时候勾了「原图」的（keep_original）一直留着；没有压缩版的（本来就小、不是图片视频）不动。
ALTER TABLE attachments ADD COLUMN keep_original boolean NOT NULL DEFAULT false;
-- 原片留到什么时候；NULL 是没有期限（选了发原片、没有压缩版、已经换过了）
ALTER TABLE attachments ADD COLUMN original_until timestamptz;
-- 原片已经换成压缩版了：下载到的就是压缩版
ALTER TABLE attachments ADD COLUMN compressed boolean NOT NULL DEFAULT false;

-- 以前发的多留一些时间，让大家先把要的原片存好
UPDATE attachments SET original_until = now() + interval '14 days' WHERE play_state = 'done' AND play_key IS NOT NULL;

CREATE INDEX attachments_original_until ON attachments (original_until) WHERE original_until IS NOT NULL;
