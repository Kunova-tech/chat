-- 资料卡：部门、职位（管理员填）和电话（自己填，管理员也能改），都可以不填
ALTER TABLE users ADD COLUMN department varchar(64);
ALTER TABLE users ADD COLUMN job_title varchar(64);
ALTER TABLE users ADD COLUMN phone varchar(32);
