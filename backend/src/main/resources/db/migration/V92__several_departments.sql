-- 一个人可以同时在几个部门（ADR-0026「一个人在几个部门」）：users.department_id 是主部门（名字旁边显示的那个），
-- 主部门以外的放在这里。没有主部门的人这里也没有（去掉主部门时，剩下的第一个接上）
CREATE TABLE user_more_departments (
    user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    department_id uuid NOT NULL REFERENCES departments (id),
    PRIMARY KEY (user_id, department_id)
);

CREATE INDEX user_more_departments_department ON user_more_departments (department_id);

-- 谁在哪个部门，主部门和别的合在一起。问「部门里有谁」「他在哪些部门」都查这个
CREATE VIEW department_people AS
SELECT department_id, id AS user_id FROM users WHERE department_id IS NOT NULL
UNION
SELECT department_id, user_id FROM user_more_departments;
