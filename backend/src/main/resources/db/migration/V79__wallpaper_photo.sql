-- 聊天背景可以用自己的图片（用户 2026-12-28 要的）：wallpaper = 'photo' 是正在用；文件和头像放在同一个目录，
-- 文件名「wall-用户 id-版本号.jpg」。换成别的背景时图片留着，方便换回来；没有图片是 NULL
ALTER TABLE users ADD COLUMN wallpaper_key text;
ALTER TABLE users DROP CONSTRAINT users_wallpaper_check;
ALTER TABLE users ADD CONSTRAINT users_wallpaper_check CHECK (wallpaper IN ('none', 'doodle', 'stars', 'photo'));
