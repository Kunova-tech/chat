-- 频道里的工作组（ADR-0035）：和话题一样是频道下面一层的子会话（parent_id 指向频道），
-- 但成员不跟着频道，由频道主单独选；员工只看得到自己在的工作组，频道主在每个工作组里。
-- 只能开在选人的频道（私密频道）里，所以 is_private 总是 true。
ALTER TABLE conversations
    ADD COLUMN workgroup boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT conversations_workgroup_is_child CHECK (NOT workgroup OR parent_id IS NOT NULL);
