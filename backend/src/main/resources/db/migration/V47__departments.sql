-- 部门表（ADR-0026）：每家公司自己的部门，中文名、英文名各一格（至少填一个），
-- 中文界面显示中文名、英文界面显示英文名，缺的那个用另一个顶上。员工指向部门（users.department_id）。
-- users.department（以前直接存的文字）留着不用：同一个开发库还有别的分支在读它

CREATE TABLE departments (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  uuid NOT NULL REFERENCES companies (id),
    name_zh     text,
    name_en     text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT departments_has_name CHECK (coalesce(name_zh, '') <> '' OR coalesce(name_en, '') <> '')
);

-- 同一家公司里中文名不重复、英文名不重复（大小写不同算一样）
CREATE UNIQUE INDEX departments_company_zh_key ON departments (company_id, lower(name_zh)) WHERE name_zh IS NOT NULL;
CREATE UNIQUE INDEX departments_company_en_key ON departments (company_id, lower(name_en)) WHERE name_en IS NOT NULL;

ALTER TABLE users ADD COLUMN department_id uuid REFERENCES departments (id);
CREATE INDEX users_department_idx ON users (department_id);

-- 把员工身上已经填了的部门搬进来：每家公司里去掉空格、大小写不同的算一个（留最早那个人的写法）。
-- 已经定好中文名的 10 个英文部门直接配上中文；别的有中文字的当中文名，其余当英文名
CREATE TEMP TABLE department_names (en text PRIMARY KEY, zh text NOT NULL);
INSERT INTO department_names (en, zh) VALUES
    ('ACCOUNT & FINANCE DEPARTMENT', '财务部'),
    ('CEO', '总裁办'),
    ('DESIGN DEPARTMENT', '设计部'),
    ('FRONT OF HOUSE DEPARTMENT', '前厅部'),
    ('HUMAN RESOURCE DEPARTMENT', '人事部'),
    ('KITCHEN SUPPORT DEPARTMENT', '厨房支援部'),
    ('MARKETING DEPARTMENT', '市场部'),
    ('MULTIMEDIA DEPARTMENT', '多媒体部'),
    ('PRODUCTION DEPARTMENT', '生产部'),
    ('TECHNOLOGY DEPARTMENT', '技术部');

-- 先放有对照的（中英都有），再放别的；别的和已经放进去的重名（比如有人直接写了「财务部」）就不再建，下面按名字挂上去
INSERT INTO departments (company_id, name_zh, name_en)
SELECT DISTINCT ON (u.company_id, n.en) u.company_id, n.zh, btrim(u.department)
  FROM users u
  JOIN department_names n ON n.en = upper(btrim(u.department))
 WHERE u.status <> 'deleted'
 ORDER BY u.company_id, n.en, u.created_at, u.id;

INSERT INTO departments (company_id, name_zh, name_en)
SELECT DISTINCT ON (u.company_id, lower(btrim(u.department)))
       u.company_id,
       CASE WHEN btrim(u.department) ~ '[一-龥]' THEN btrim(u.department) END,
       CASE WHEN btrim(u.department) !~ '[一-龥]' THEN btrim(u.department) END
  FROM users u
 WHERE btrim(coalesce(u.department, '')) <> ''
   AND u.status <> 'deleted'
   AND upper(btrim(u.department)) NOT IN (SELECT en FROM department_names)
 ORDER BY u.company_id, lower(btrim(u.department)), u.created_at, u.id
ON CONFLICT DO NOTHING;

UPDATE users u
   SET department_id = d.id
  FROM departments d
 WHERE d.company_id = u.company_id
   AND btrim(coalesce(u.department, '')) <> ''
   AND u.status <> 'deleted'
   AND (lower(btrim(u.department)) = lower(d.name_en) OR lower(btrim(u.department)) = lower(d.name_zh));

DROP TABLE department_names;
