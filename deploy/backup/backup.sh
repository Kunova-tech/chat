#!/usr/bin/env bash
# 每天凌晨由 cron 运行：导出数据库、打包上传的文件 → restic 加密 → 传到 VPS 以外。
# 要用 root 的 crontab（sudo crontab -e）：上传的文件归容器里的 10001 用户、权限 600，普通用户读不到，文件那份会备份不上。
#   0 3 * * * /opt/chat/deploy/backup/backup.sh >> /var/log/chat-backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
# 按 KEY=VALUE 读 .env（不当脚本执行，Windows 换行和带空格的值都没事），见 load-env.sh
source backup/load-env.sh
load_env .env

echo "[$(date -Is)] backup start"
docker compose exec -T postgres \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom \
  | restic backup --stdin --stdin-filename "chat-$(date +%F).dump" --tag db

# 上传的文件（restic 按内容去重，每天只传新增的部分）
restic backup ../data/files --tag files

# 保留 7 个日备份、4 个周备份、6 个月备份
restic forget --tag db --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
restic forget --tag files --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
echo "[$(date -Is)] backup done"
