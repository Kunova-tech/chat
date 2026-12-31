-- 「工作」（ADR-0044）：工作本身在 AIOS，这里只记谁有工作这一格、哪几项有新变化、同步到哪里、今天早上提醒过谁
-- 在 AIOS 里有账号的人（按邮箱对上的），后台每几分钟照 AIOS 的名单换一次；AIOS 连不上时用上一次的
CREATE TABLE work_accounts (
    user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE
);

-- 有新变化、还没点开看的工作：表格里的红点。counted = 还没打开过「工作」，竖栏的红色数字数它
CREATE TABLE work_marks (
    user_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    item_id   uuid NOT NULL,
    counted   boolean NOT NULL DEFAULT true,
    marked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_id)
);
CREATE INDEX work_marks_item_idx ON work_marks (item_id);

-- AIOS 的变化看到第几条了。只有一行
CREATE TABLE work_feed (
    only_row   boolean PRIMARY KEY DEFAULT true CHECK (only_row),
    last_event bigint NOT NULL
);

CREATE TABLE work_morning_sent (
    user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    sent_on date NOT NULL
);

-- 「问 Head」时跟着问题一起发的工作卡片：发的时候那项工作的样子
ALTER TABLE messages ADD COLUMN work_card jsonb;
