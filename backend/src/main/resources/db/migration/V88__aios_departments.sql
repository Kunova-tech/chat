-- 部门跟着 AIOS（ADR-0042）：哪家公司跟着 AIOS 的哪个集团或公司，部门对上 AIOS 的哪一个。员工不跟，还是在这里管。
-- aios_id 是 AIOS 那边部门的编号，空的是只在 chat 有的部门；aios_gone_at 是 AIOS 删了（或停用了）、这里还有人所以先留着的时间
ALTER TABLE departments ADD COLUMN aios_id varchar(64);
ALTER TABLE departments ADD COLUMN aios_gone_at timestamptz;
CREATE UNIQUE INDEX departments_company_aios_key ON departments (company_id, aios_id) WHERE aios_id IS NOT NULL;

CREATE TABLE aios_links (
    company_id  uuid PRIMARY KEY REFERENCES companies (id) ON DELETE CASCADE,
    entity_id   varchar(64) NOT NULL,
    entity_name text NOT NULL,
    started_by  uuid REFERENCES users (id) ON DELETE SET NULL,
    started_at  timestamptz NOT NULL DEFAULT now(),
    -- 上一次拿到名单是什么时候；现在拿不到的话是什么原因（AiosProblem 的名字），拿到了就是空
    last_ok_at  timestamptz NOT NULL DEFAULT now(),
    problem     varchar(32)
);
