-- 部门频道（2026-12-21）：每个部门可以连一个频道（默认频道或选人的频道，不能是话题、工作组）。
-- 有人进了部门就进这个频道（和它的团队），离开部门就退出这个频道。表归会话模块，部门删了、频道删了这一行跟着没
CREATE TABLE department_channels (
    department_id uuid PRIMARY KEY REFERENCES departments (id) ON DELETE CASCADE,
    channel_id    uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    linked_by     uuid REFERENCES users (id) ON DELETE SET NULL,
    linked_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX department_channels_channel ON department_channels (channel_id);
