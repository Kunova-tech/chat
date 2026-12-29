-- 几点读的：每次读到新位置记一行（「已读 09:18」和「谁读了」名单上的时间）。
-- 某人几点读了第 n 条 = 他的记录里 seq >= n 的第一行。退出会话时跟着成员行一起删。
CREATE TABLE read_marks (
    conversation_id uuid        NOT NULL,
    user_id         uuid        NOT NULL,
    seq             bigint      NOT NULL,
    -- 空的是这个功能上线前读的，不知道几点
    read_at         timestamptz,
    PRIMARY KEY (conversation_id, user_id, seq),
    FOREIGN KEY (conversation_id, user_id) REFERENCES conversation_members (conversation_id, user_id) ON DELETE CASCADE
);

-- 上线前已经读到的位置垫一行没有时间的，不然旧消息会被算成上线后第一次打开时才读
INSERT INTO read_marks (conversation_id, user_id, seq)
SELECT m.conversation_id, m.user_id, greatest(m.last_read_seq, m.shown_read_seq)
FROM conversation_members m
JOIN conversations c ON c.id = m.conversation_id
WHERE c.type <> 'self' AND greatest(m.last_read_seq, m.shown_read_seq) > 0;
