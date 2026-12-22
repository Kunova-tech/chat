#!/usr/bin/env bash
# 每天凌晨由 cron 运行：导出数据库、打包上传的文件 → restic 加密 → 传到 VPS 以外。
# 要用 root 的 crontab（sudo crontab -e）：上传的文件归容器里的 10001 用户、权限 600，普通用户读不到，文件那份会备份不上。
#   0 3 * * * /opt/chat/deploy/backup/backup.sh >> /var/log/chat-backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
# 按 KEY=VALUE 读 .env（不当脚本执行，Windows 换行和带空格的值都没事），见 load-env.sh
source backup/load-env.sh
load_env .env

# 数据库和文件是同一批，用同一个标签；两份都传好了才从 partial 改成 complete，恢复时只用 complete 的
BATCH="batch-$(date -u +%Y%m%dT%H%M%SZ)"
echo "[$(date -Is)] backup start ${BATCH}"
docker compose exec -T postgres \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom \
  | restic backup --stdin --stdin-filename "chat-$(date +%F).dump" --tag db --tag "$BATCH" --tag partial

# 上传的文件（restic 按内容去重，每天只传新增的部分）
restic backup ../data/files --tag files --tag "$BATCH" --tag partial

restic tag --tag "$BATCH" --add complete --remove partial

# 保留 7 个日备份、4 个周备份、6 个月备份，只算完整的；没做完的留一周好查原因。
# 按机器分组：默认还按路径分，数据库那份每天文件名不同、标签也每批不同，会每份自成一组、永远不删
restic forget --tag db,complete --group-by host --keep-daily 7 --keep-weekly 4 --keep-monthly 6
restic forget --tag files,complete --group-by host --keep-daily 7 --keep-weekly 4 --keep-monthly 6
restic forget --tag partial --group-by host --keep-within 7d --prune
echo "[$(date -Is)] backup done"
