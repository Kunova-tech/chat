-- 公司和审批注册：同一个数据库给几家公司用，账号和团队记着属于哪家公司。
-- 新人申请后由公司的超级管理员批准，批准时生成用户名（同公司内唯一）和临时密码。
-- 升级前的账号和团队全部归 kunzz 这家公司。

-- 公司。code 就是公司 ID（登录名 hms@kunzz 里 @ 后面那段），全局唯一，建好不能改
CREATE TABLE companies (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code         varchar(20) NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,19}$'),
    name         varchar(80) NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    disabled_at  timestamptz
);

INSERT INTO companies (code, name) VALUES ('kunzz', 'Kunzz Holdings Sdn.Bhd');

-- 账号：属于哪家公司、用户名、审核状态、超级管理员、平台管理员、临时密码、最后登录时间。
-- display_name 从「自己起的显示名」变成「公司登记的真名」，加长到 80 字
ALTER TABLE users
    ADD COLUMN company_id               uuid REFERENCES companies (id),
    ADD COLUMN username                 varchar(20) CHECK (username ~ '^[a-z0-9]{2,20}$'),
    ADD COLUMN status                   varchar(16) NOT NULL DEFAULT 'active'
        CHECK (status IN ('pending', 'active', 'rejected', 'disabled')),
    ADD COLUMN company_role             varchar(16) CHECK (company_role = 'superadmin'),
    ADD COLUMN platform_admin           boolean     NOT NULL DEFAULT false,
    ADD COLUMN must_change_password     boolean     NOT NULL DEFAULT false,
    ADD COLUMN temp_password_expires_at timestamptz,
    ADD COLUMN last_sign_in_at          timestamptz,
    ALTER COLUMN display_name TYPE varchar(80);

UPDATE users SET company_id = (SELECT id FROM companies WHERE code = 'kunzz');
-- 注册了但没点验证链接的老账号当成等审核的申请，出现在 kunzz 的申请列表里
UPDATE users SET status = 'pending' WHERE email_verified_at IS NULL;
ALTER TABLE users ALTER COLUMN company_id SET NOT NULL;

-- 邮箱从全局唯一改成同一家公司里唯一；被拒的申请不占邮箱（重新申请是新的一行）
ALTER TABLE users DROP CONSTRAINT users_email_key;
CREATE UNIQUE INDEX users_company_email_key ON users (company_id, email) WHERE status <> 'rejected';
CREATE UNIQUE INDEX users_company_username_key ON users (company_id, username) WHERE username IS NOT NULL;
-- 老账号用邮箱登录、忘记密码时按邮箱找（原来的唯一约束顺带提供了这个索引）
CREATE INDEX users_email_idx ON users (email);

-- 团队属于建团队的人的公司
ALTER TABLE teams ADD COLUMN company_id uuid REFERENCES companies (id);
UPDATE teams SET company_id = (SELECT id FROM companies WHERE code = 'kunzz');
ALTER TABLE teams ALTER COLUMN company_id SET NOT NULL;

-- 管理操作记录（批准、拒绝、重发临时密码、停用……）：只记，不显示
CREATE TABLE admin_actions (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id      uuid        REFERENCES companies (id),
    actor_id        uuid        NOT NULL REFERENCES users (id),
    target_user_id  uuid        REFERENCES users (id),
    action          varchar(40) NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now()
);
