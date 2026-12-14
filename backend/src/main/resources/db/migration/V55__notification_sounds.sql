-- 声音设置，跟着账号走（和免打扰在同一行）：
-- message_sound：收到要提醒的消息时的提示音，off 是不响；call_sound：来电铃声，off 是不响（来电窗口照样弹）。
-- 可选的值由后端检查（Sounds.java），新增声音不用改表。
ALTER TABLE notification_settings
    ADD COLUMN message_sound varchar(20) NOT NULL DEFAULT 'chime',
    ADD COLUMN call_sound    varchar(20) NOT NULL DEFAULT 'classic';
