-- 「显示为离线」时读的消息不让别人看到「已读」：记下别人看到的读到哪，不跟着自己的 last_read_seq 往前走。
-- 空的是没有藏着的（别人看到的就是 greatest(last_read_seq, shown_read_seq)）；换回别的状态、再打开这个会话才放开
ALTER TABLE conversation_members ADD COLUMN hidden_read_from bigint;
