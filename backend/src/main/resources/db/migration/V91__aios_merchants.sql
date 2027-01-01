-- AIOS 有很多商户了（ADR-0042「多个商户」）：chat 的一家公司对 AIOS 的一个集团，或者一家不属于集团的公司，
-- 一个集团（公司）只能开给一家。商户只用来分组和看有没有停用。
ALTER TABLE aios_links ADD COLUMN entity_type varchar(16) NOT NULL DEFAULT 'group';
ALTER TABLE aios_links ADD COLUMN merchant_id varchar(64);
ALTER TABLE aios_links ADD COLUMN merchant_name text;
-- 「工作」答不答这个商户（AIOS 那边现在只答一个）：不答的公司没有「工作」。以前连上的就是它答的那个，下一次更新会再确认
ALTER TABLE aios_links ADD COLUMN work boolean NOT NULL DEFAULT false;
UPDATE aios_links SET work = true;
-- 商户停用了、集团找不到了，超级管理员点过「先留着」：不再亮红点。换了一种问题又会亮
ALTER TABLE aios_links ADD COLUMN problem_seen boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX aios_links_entity_key ON aios_links (entity_id);

-- 集团下面哪一家公司的部门；集团自己的（总部）是空
ALTER TABLE departments ADD COLUMN aios_company text;
