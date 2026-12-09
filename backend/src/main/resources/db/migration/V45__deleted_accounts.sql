-- 管理员删除员工（V45）：消息、表情等还引用着这个人，不能真删那一行，改成状态 deleted。
-- 删除时清掉邮箱（换成占位地址，原来的邮箱可以再用）、密码、头像和资料卡，名字换成「Deleted user」。
ALTER TABLE users DROP CONSTRAINT users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
    CHECK (status IN ('pending', 'active', 'rejected', 'disabled', 'deleted'));
