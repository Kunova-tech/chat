-- 只有一家公司、邮箱登录、设密码链接（ADR-0018）。结构只动一处：登录链接多一种用途。
ALTER TABLE user_tokens DROP CONSTRAINT user_tokens_purpose_check;
ALTER TABLE user_tokens ADD CONSTRAINT user_tokens_purpose_check
    CHECK (purpose IN ('verify_email', 'reset_password', 'set_password'));

-- 没有临时密码了：还没改掉临时密码的人，临时密码作废，等他点忘记密码或管理员重发链接
UPDATE users SET password_hash = NULL, must_change_password = false, temp_password_expires_at = NULL
 WHERE must_change_password;
