#!/usr/bin/env bash
# 把 restic 里的备份恢复到当前环境：数据库 + 上传的文件。每月在 staging 演练一次。
#   sudo ./restore.sh                         恢复最近一批完整的备份
#   sudo ./restore.sh batch-20261222T030000Z  恢复指定的一批（restic snapshots 查看，要带 complete 标签）
#   sudo ./restore.sh <db快照> <files快照>     自己指定两份快照（不检查是不是同一批）
# 要用 root 跑：上传的文件归容器里的 10001 用户，普通用户写不进去，root 恢复时会把属主一起还原。
set -euo pipefail
cd "$(dirname "$0")/.."
# 按 KEY=VALUE 读 .env（不当脚本执行，Windows 换行和带空格的值都没事），见 load-env.sh
source backup/load-env.sh
load_env .env

if [ $# -ge 2 ]; then
  DB=("$1") FILES=("$2") WHAT="数据库 $1，文件 $2"
else
  # 数据库和文件都在、都标了 complete 的才算一批
  complete="$( (restic snapshots --json --tag complete | grep -o '"batch-[0-9TZ]*"' || true) | tr -d '"' | sort | uniq -c | awk '$1 == 2 { print $2 }')"
  BATCH="${1:-$(tail -n 1 <<< "$complete")}"
  if [ -z "$BATCH" ] || ! grep -qx -- "$BATCH" <<< "$complete"; then
    echo "没有找到完整的备份 ${BATCH}（数据库和文件要是同一批）" >&2
    exit 1
  fi
  DB=(--tag "db,$BATCH" latest) FILES=(--tag "files,$BATCH" latest) WHAT="$BATCH"
fi

read -r -p "会把 ${POSTGRES_DB} 数据库换成备份（${WHAT}）里的，data/files 里的文件补回和覆盖，输入 yes 继续: " answer
[ "$answer" = "yes" ] || { echo "已取消"; exit 1; }

source backup/restore-lib.sh
DUMP="$(restic ls "${DB[@]}" | grep '\.dump$')"
restic dump "${DB[@]}" "$DUMP" | load_new_db
check_new_db
# 文件按备份时的绝对路径恢复（/opt/chat/data/files）。只补回和覆盖，不删现在的，所以网站开着也能做
restic restore "${FILES[@]}" --target /
swap_db
echo "恢复完成：${WHAT}"
