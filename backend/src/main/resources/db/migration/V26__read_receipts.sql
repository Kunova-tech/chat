-- 已读回执：每个人可以关掉「发送已读回执」，关了别人看不到他读没读，他也看不到别人的
ALTER TABLE users ADD COLUMN share_read_receipts boolean NOT NULL DEFAULT true;
