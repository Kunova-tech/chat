-- 小群可以有自己的图标（成员上传的照片）。文件名放在这里，文件在头像目录的 groups 子目录里；没有图标是 NULL
ALTER TABLE conversations ADD COLUMN icon_key text;
