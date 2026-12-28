-- 聊天里直接打开文件（ADR-0038）：Word、PPT 转好的 PDF，或者 Excel 读成的表格（JSON），存成文件，这里记它的 key；没打开过是 NULL
ALTER TABLE attachments ADD COLUMN preview_key varchar(64);
-- 引用文件里的一个位置：{attachmentId, page} 或 {attachmentId, sheet, cell, text}。文件撤回了就查不到附件，不再显示名字和内容
ALTER TABLE messages ADD COLUMN file_quote jsonb;
