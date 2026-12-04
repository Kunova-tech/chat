#!/usr/bin/env bash
# 备份方案 A（还没有 VPS 以外的存储时，docs/runbook.md「备份」）：每晚在这台 VPS 上导出数据库、打包上传的文件，各留 7 天。
# 只防误操作和误删；整台 VPS 坏了要靠 Hostinger 的自动备份。用部署用户的 crontab 跑，不需要 root：
#   15 2 * * * /opt/chat/deploy/backup/local-backup.sh >> /opt/chat/data/backups/local-backup.log 2>&1
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
# 按 KEY=VALUE 读 .env（不当脚本执行），见 load-env.sh
source backup/load-env.sh
load_env .env

OUT=../data/backups
DAY=$(date +%F)
echo "[$(date -Is)] local backup start"

# 先写到 .tmp，成功了再改名：中途失败不会留下一个看起来完整、其实是半截的备份。
# exec 都从 /dev/null 读，不吃掉调用方的标准输入。
docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom \
  < /dev/null > "$OUT/chat-$DAY.dump.tmp"
mv "$OUT/chat-$DAY.dump.tmp" "$OUT/chat-$DAY.dump"

# 上传的文件归容器里的 10001 用户、权限 600，部署用户读不到，所以在后端容器里（就是 10001）打包
docker compose exec -T app tar -C /var/lib/chat/files -czf - . \
  < /dev/null > "$OUT/files-$DAY.tar.gz.tmp"
mv "$OUT/files-$DAY.tar.gz.tmp" "$OUT/files-$DAY.tar.gz"

# 只留最近 7 天；清掉以前失败留下的 .tmp
find "$OUT" -maxdepth 1 \( -name 'chat-*.dump' -o -name 'files-*.tar.gz' \) -mtime +6 -delete
find "$OUT" -maxdepth 1 -name '*.tmp' -mmin +60 -delete
echo "[$(date -Is)] local backup done, backups use $(du -sh "$OUT" | cut -f1)"
