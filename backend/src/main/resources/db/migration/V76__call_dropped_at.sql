-- 私聊通话里一方断网时先等一会儿，不马上结束（ADR-0022）。
-- dropped_at：服务器什么时候发现他断开的；他还算在通话里（state 仍是 joined），回来了就清空，等够时间没回来才算离开。
-- 存在库里，等待期间后端重启了也会到点结束
ALTER TABLE call_participants ADD COLUMN dropped_at timestamptz;
CREATE INDEX call_participants_dropped ON call_participants (dropped_at) WHERE dropped_at IS NOT NULL;
