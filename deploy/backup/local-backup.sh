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
# 每次备份一个文件夹：batch-<日期>_<时分秒>/ 里是 db.dump 和 files.tar.gz。
# 先写在 .tmp 文件夹里，两份都好了、检查过了，才一次改名成正式的：看得到 batch-… 就一定是同一次的完整两份，
# 中途失败、同一天跑两次，都不会一份新一份旧。
STAMP=$(date +%F_%H%M%S)
WORK="$OUT/batch-$STAMP.tmp"
echo "[$(date -Is)] local backup start"
mkdir "$WORK"

# exec 都从 /dev/null 读，不吃掉调用方的标准输入
docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom \
  < /dev/null > "$WORK/db.dump"
docker compose exec -T postgres pg_restore --list < "$WORK/db.dump" > /dev/null

# 上传的文件归容器里的 10001 用户、权限 600，部署用户读不到，所以在后端容器里（就是 10001）打包。
# 数据库导出好了、文件没打包成：数据库那份单独留着（chat-<日期>_<时分秒>.db-only.dump），恢复脚本不会把它当成完整的
if ! docker compose exec -T app tar -C /var/lib/chat/files -czf - . < /dev/null > "$WORK/files.tar.gz" \
  || ! gzip -t "$WORK/files.tar.gz"; then
  mv "$WORK/db.dump" "$OUT/chat-$STAMP.db-only.dump"
  rm -rf "$WORK"
  echo "[$(date -Is)] local backup FAILED: files not packed, database kept as chat-$STAMP.db-only.dump" >&2
  exit 1
fi
mv "$WORK" "$OUT/batch-$STAMP"

# 只留最近 7 天（chat-*.dump、files-*.tar.gz 是 2026-12 以前的放法）；清掉以前失败留下的 .tmp
find "$OUT" -mindepth 1 -maxdepth 1 -type d -name 'batch-*' ! -name '*.tmp' -mtime +6 -exec rm -rf {} +
find "$OUT" -maxdepth 1 -type f \( -name 'chat-*.dump' -o -name 'files-*.tar.gz' \) -mtime +6 -delete
find "$OUT" -mindepth 1 -maxdepth 1 -name '*.tmp' -mmin +60 -exec rm -rf {} +
echo "[$(date -Is)] local backup done: batch-$STAMP, backups use $(du -sh "$OUT" | cut -f1)"
