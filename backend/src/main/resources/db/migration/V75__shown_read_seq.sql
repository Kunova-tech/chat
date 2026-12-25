-- 「标为未读」以前读到过哪：别人看到的「已读」（已读回执）取它和 last_read_seq 里大的那个。
-- 标为未读把 last_read_seq 往回退，那是给自己看的未读数；以前回执也跟着退，对方那边已经显示的「已读」就没了。
-- 没标过未读的是 0，不用补旧数据
ALTER TABLE conversation_members ADD COLUMN shown_read_seq bigint NOT NULL DEFAULT 0;
