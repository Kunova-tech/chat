-- 聊天背景（2026-12）：每个人在「设置 → 外观」自己选，跟着账号走。NULL 是没选过，用默认那套（前端 lib/wallpaper.ts 定）
ALTER TABLE users ADD COLUMN wallpaper text
    CHECK (wallpaper IN ('none', 'doodle', 'life', 'leaf', 'stars', 'waves', 'hive'));
