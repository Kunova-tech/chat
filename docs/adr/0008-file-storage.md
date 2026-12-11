# ADR-0008：文件存在 VPS 硬盘，存储做成可替换的接口

- 状态：已接受
- 日期：2026-12-03

## 决定

- 文件内容通过 `app.chat.file.FileStorage` 接口存取。第一版的实现是 `LocalDiskFileStorage`：
  存在 VPS 的 `/opt/chat/data/files`（容器里是 `/var/lib/chat/files`），本地开发存在 `backend/data/files`。
- 上传和下载都经过后端。下载前由后端检查请求的人是不是这个会话的成员，不是就返回 403。没有公开链接。
- 存储 key 由服务器生成（UUID），不用用户给的文件名；原文件名只存在 attachments 表里。
- 单个文件上限 2 GB，什么类型都一样（2026-12-11 从 25 MB / 视频 100 MB 放宽）。一个请求最多 100 MB（`spring.servlet.multipart.max-file-size`）；
  更大的网页走分片上传（`UploadSessions`，表 `upload_sessions`）：切成 1–16 MB 的块一块一个请求传，因为正式环境前面的 Traefik 要求 60 秒内收完一个请求。
  传到一半的内容在文件目录的 `.uploads/` 里（同一块盘，传完直接改名），24 小时没动静的删掉。
- 每天的备份同时包含数据库和这个文件目录（`deploy/backup/backup.sh`）。

## 原因

- 所有东西都在一台 VPS 上，不用再开对象存储账号，部署和排错最简单。
- 团队内部几十人的用量，VPS 的硬盘和带宽足够。
- 接口隔离：以后切到 Cloudflare R2 等对象存储，只要新写一个实现、改配置，调用方不用改。

## 代价和放弃的方案

- 文件流量经过后端，占 VPS 带宽；硬盘会被逐渐用掉，要监控（用到 70% 时扩容或切对象存储）。
- VPS 坏了，文件只能从异地备份恢复，最多丢一天的上传。
- 放弃：一开始就用 Cloudflare R2（多一个外部服务要开通和管理）；自建 MinIO（社区版 2025 年起只维护、不再发布官方镜像）。
