-- 个人资料页的封面照片（2026-12）：文件和头像放在同一个目录，文件名「cover-用户 id-版本号.jpg」，没有封面是 NULL
ALTER TABLE users ADD COLUMN cover_key text;
