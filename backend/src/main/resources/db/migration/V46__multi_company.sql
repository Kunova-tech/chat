-- 多家公司（ADR-0025，推翻 ADR-0018 的「只有一家公司」）：超级管理员开公司，公司之间完全隔开。
-- 一个邮箱只属于一家公司（全局唯一），登录照旧只填邮箱和密码。

-- 以前留下的别的公司（不是 kunzz 的）先停用：那些是测试数据，要用的话超级管理员在「公司」页恢复
UPDATE companies SET disabled_at = now() WHERE code <> 'kunzz' AND disabled_at IS NULL;

-- 别的公司里和别人重复的邮箱（被拒的申请不算）改成占位地址，kunzz 的人保留原来的邮箱。
-- 两家别的公司之间重复的，两边都改
UPDATE users u
   SET email = 'legacy-' || u.id || '@legacy.invalid', updated_at = now()
 WHERE u.status <> 'rejected'
   AND u.company_id <> (SELECT id FROM companies WHERE code = 'kunzz')
   AND EXISTS (SELECT 1 FROM users o WHERE o.email = u.email AND o.id <> u.id AND o.status <> 'rejected');

-- 邮箱全局唯一（被拒的申请不占邮箱）。原来按公司唯一的索引被它包含了，删掉
CREATE UNIQUE INDEX users_email_global_key ON users (email) WHERE status <> 'rejected';
DROP INDEX users_company_email_key;

-- 超级管理员（platform_admin）从头算：以前的平台管理员不再算，启动时由 PLATFORM_ADMIN_EMAIL 重新指定
UPDATE users SET platform_admin = false;

-- 按公司找同事、找团队
CREATE INDEX users_company_status_idx ON users (company_id, status);
CREATE INDEX teams_company_idx ON teams (company_id);
