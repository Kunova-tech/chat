-- 贴纸改成像微信、WhatsApp：别人发的贴纸只能收藏那一张，看不到、加不了别人的整个包。
-- 以前「添加」过别人整个包的（面板里有别人的包，跟着主人变），变成各人自己的一份复制：
-- 包名、贴纸、顺序、在面板里的位置都不变，图片文件共用；以后主人再改，他们这份不跟着变。

CREATE TEMP TABLE pack_copies ON COMMIT DROP AS
SELECT usp.user_id, usp.pack_id AS old_id, gen_random_uuid() AS new_id, usp.position, usp.added_at
FROM user_sticker_packs usp
JOIN sticker_packs p ON p.id = usp.pack_id
WHERE p.owner_id <> usp.user_id;

INSERT INTO sticker_packs (id, owner_id, name, created_at, updated_at)
SELECT c.new_id, c.user_id, p.name, now(), now()
FROM pack_copies c JOIN sticker_packs p ON p.id = c.old_id;

INSERT INTO stickers (id, pack_id, file_key, emoji, width, height, position, created_at)
SELECT gen_random_uuid(), c.new_id, s.file_key, s.emoji, s.width, s.height, s.position, s.created_at
FROM pack_copies c JOIN stickers s ON s.pack_id = c.old_id;

DELETE FROM user_sticker_packs usp
USING pack_copies c
WHERE usp.user_id = c.user_id AND usp.pack_id = c.old_id;

INSERT INTO user_sticker_packs (user_id, pack_id, position, added_at)
SELECT user_id, new_id, position, added_at FROM pack_copies;
