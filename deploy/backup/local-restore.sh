#!/usr/bin/env bash
# 从本机备份（方案 A，local-backup.sh）恢复：数据库 + 上传的文件。用部署用户跑，不需要 root。
#   ./local-restore.sh                       恢复最近一次的
#   ./local-restore.sh 2026-12-21            恢复这一天最后一次的
#   ./local-restore.sh 2026-12-21_021500     恢复这一次的（data/backups/batch-… 里的那个时间）
set -euo pipefail
cd "$(dirname "$0")/.."
source backup/load-env.sh
load_env .env

OUT=../data/backups
WANT="${1:-}"
[[ "$WANT" =~ ^([0-9]{4}-[0-9]{2}-[0-9]{2}(_[0-9]{6})?)?$ ]] || { echo "写日期（2026-12-21）或批次（2026-12-21_021500）" >&2; exit 1; }

# 名字里的时间越晚越靠后，最后一个就是最近的。.tmp 是没做完的，不算
BATCH="" DUMP="" FILES=""
for d in "$OUT"/batch-"$WANT"*/; do
  name="${d%/}"; name="${name##*/batch-}"
  [[ "$name" != *.tmp ]] && [ -f "$d/db.dump" ] || continue
  # files/ 是现在的放法，files.tar.gz 是 2026-12-28 以前的
  if [ -d "$d/files" ]; then f="$OUT/batch-$name/files"; elif [ -f "$d/files.tar.gz" ]; then f="$OUT/batch-$name/files.tar.gz"; else continue; fi
  BATCH="$name" DUMP="$OUT/batch-$name/db.dump" FILES="$f"
done
# 2026-12 以前的放法：chat-<日期>.dump 和 files-<日期>.tar.gz
if [ -z "$BATCH" ]; then
  for f in "$OUT"/files-${WANT:-????-??-??}.tar.gz; do
    name="${f##*/files-}"; name="${name%.tar.gz}"
    [ -f "$f" ] && [ -f "$OUT/chat-$name.dump" ] || continue
    BATCH="$name" DUMP="$OUT/chat-$name.dump" FILES="$f"
  done
fi
[ -n "$BATCH" ] || { echo "没有找到 ${WANT:-任何一天} 完整的备份（数据库和文件都要有）" >&2; exit 1; }

read -r -p "会把 ${POSTGRES_DB} 数据库换成 ${BATCH} 的备份，data/files 里的文件补回和覆盖，输入 yes 继续: " answer
[ "$answer" = "yes" ] || { echo "已取消"; exit 1; }

source backup/restore-lib.sh
[ -d "$FILES" ] || gzip -t "$FILES"
# 只打包文件、不带文件夹：备份里的文件夹是部署用户的权限（700），不能盖到正在用的文件夹上
pack_files() {
  if [ -d "$FILES" ]; then
    (cd "$FILES" && find . -type f -print0 | tar --null --verbatim-files-from -T - -cf -)
  else
    gzip -dc "$FILES"
  fi
}
load_new_db < "$DUMP"
check_new_db
# 在后端镜像里（10001 用户）解开，属主和权限不变。只补回和覆盖，备份之后新传的文件还在，所以网站开着也能做
pack_files | docker compose run --rm --no-deps -T --entrypoint tar app -C /var/lib/chat/files -xf -
swap_db
echo "恢复完成：${BATCH}"
