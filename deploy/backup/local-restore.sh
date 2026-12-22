#!/usr/bin/env bash
# 从本机备份（方案 A，local-backup.sh）恢复：数据库 + 上传的文件。用部署用户跑，不需要 root。
#   ./local-restore.sh               恢复最近一天的
#   ./local-restore.sh 2026-12-21    恢复这一天的
set -euo pipefail
cd "$(dirname "$0")/.."
source backup/load-env.sh
load_env .env

OUT=../data/backups
DAY="${1:-}"
if [ -z "$DAY" ]; then
  for f in "$OUT"/files-????-??-??.tar.gz; do
    d="${f##*/files-}"; d="${d%.tar.gz}"
    if [ -f "$OUT/chat-$d.dump" ]; then DAY="$d"; fi
  done
fi
DUMP="$OUT/chat-$DAY.dump" FILES="$OUT/files-$DAY.tar.gz"
[ -n "$DAY" ] && [ -f "$DUMP" ] && [ -f "$FILES" ] || { echo "没有找到 ${DAY:-任何一天} 完整的备份（数据库和文件都要有）" >&2; exit 1; }

read -r -p "会把 ${POSTGRES_DB} 数据库换成 ${DAY} 的备份，data/files 里的文件补回和覆盖，输入 yes 继续: " answer
[ "$answer" = "yes" ] || { echo "已取消"; exit 1; }

source backup/restore-lib.sh
gzip -t "$FILES"
load_new_db < "$DUMP"
check_new_db
# 在后端镜像里（10001 用户）解开，属主和权限不变。只补回和覆盖，备份之后新传的文件还在，所以网站开着也能做
docker compose run --rm --no-deps -T --entrypoint tar app -C /var/lib/chat/files -xzf - < "$FILES"
swap_db
echo "恢复完成：${DAY}"
