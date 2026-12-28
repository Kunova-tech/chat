-- 聊天背景只留办公涂鸦、星空和不要图案（用户 2026-12-28 定的）。选过去掉的四套的人回到「没选过」，用默认的办公涂鸦
ALTER TABLE users DROP CONSTRAINT users_wallpaper_check;
UPDATE users SET wallpaper = NULL WHERE wallpaper NOT IN ('none', 'doodle', 'stars');
ALTER TABLE users ADD CONSTRAINT users_wallpaper_check CHECK (wallpaper IN ('none', 'doodle', 'stars'));
