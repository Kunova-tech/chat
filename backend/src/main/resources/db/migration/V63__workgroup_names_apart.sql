-- 话题和工作组的名字分开查重（ADR-0035）：员工看不到的工作组不能挡住他开同名的话题，
-- 不然「名字已被占用」等于告诉他有这么一个工作组。同一个频道里话题之间、工作组之间还是不能重名。
DROP INDEX conversations_topic_name_key;
CREATE UNIQUE INDEX conversations_topic_name_key ON conversations (parent_id, lower(name))
    WHERE parent_id IS NOT NULL AND NOT workgroup;
CREATE UNIQUE INDEX conversations_workgroup_name_key ON conversations (parent_id, lower(name))
    WHERE workgroup;
