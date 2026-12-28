#!/usr/bin/env bash
# 备份方案 A（还没有 VPS 以外的存储时，docs/runbook.md「备份」）：每晚在这台 VPS 上导出数据库、备份上传的文件，各留 7 天。
# 只防误操作和误删；整台 VPS 坏了要靠 Hostinger 的自动备份。用部署用户的 crontab 跑，不需要 root：
#   15 2 * * * /opt/chat/deploy/backup/local-backup.sh >> /opt/chat/data/backups/local-backup.log 2>&1
set -euo pipefail
umask 077
# 排序和比较名单要用同一种顺序
export LC_ALL=C
cd "$(dirname "$0")/.."
# 按 KEY=VALUE 读 .env（不当脚本执行），见 load-env.sh
source backup/load-env.sh
load_env .env

OUT=../data/backups
# 每次备份一个文件夹：batch-<日期>_<时分秒>/ 里是 db.dump 和 files/。
# files/ 看起来每份都是完整的一套，其实和前一份一样的文件是硬链接，硬盘上只存一份：7 份备份只占「一套文件 + 这几天变过的」。
# 删掉哪一份都不影响别的几份。因为是同一份，不要手动改 files/ 里的内容，改了每份备份都跟着变。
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

# 上传的文件归容器里的 10001 用户、权限 600，部署用户读不到，所以在后端容器里（就是 10001）列名单、打包。
# 名单一条是「大小 改动时间（秒）路径」，用 \0 隔开。.uploads、.edits、.plays 是传到一半、转到一半的临时文件，不备份。
list_live() {
  docker compose exec -T app sh -c \
    'cd /var/lib/chat/files && find . \( -path ./.uploads -o -path ./.edits -o -path ./.plays \) -prune -o -type f -printf "%s %Ts %P\0"' \
    < /dev/null | sort -z > "$1"
}
list_copy() { (cd "$WORK/files" && find . -type f -printf '%s %Ts %P\0') | sort -z > "$1"; }
count() { tr -cd '\0' < "$1" | wc -c; }

# 每步都写 || return 1：在 if 里调用的函数，set -e 不管用
backup_files() {
  local prev="" d
  for d in "$OUT"/batch-*/; do
    d="${d%/}"
    if [[ "$d" != *.tmp ]] && [ -d "$d/files" ]; then prev="$d"; fi
  done
  if [ -n "$prev" ]; then cp -al "$prev/files" "$WORK/files" || return 1; else mkdir "$WORK/files" || return 1; fi

  list_live "$WORK/live" || return 1
  list_copy "$WORK/copy" || return 1
  # 已经删掉或者变过的先去掉（只是去掉这一份的链接，前几份里的还在），再从容器里拿这一份缺的
  comm -z -13 "$WORK/live" "$WORK/copy" | cut -z -d' ' -f3- > "$WORK/drop" || return 1
  (cd "$WORK/files" && xargs -0 -r rm -f --) < "$WORK/drop" || return 1
  comm -z -23 "$WORK/live" "$WORK/copy" | cut -z -d' ' -f3- > "$WORK/fetch" || return 1
  if [ -s "$WORK/fetch" ]; then
    # 打包时正好有人删了文件，tar 会报错，不能算失败。拿没拿全看下面的核对，不看 tar 的结果
    docker compose exec -T app tar -C /var/lib/chat/files --null --verbatim-files-from -T - -cf - < "$WORK/fetch" \
      | tar -C "$WORK/files" -xpf - || true
  fi

  # 核对：开始时有、现在还在、没变过的文件，备份里都要有，大小和时间也要一样
  list_live "$WORK/live2" || return 1
  list_copy "$WORK/copy" || return 1
  comm -z -12 "$WORK/live" "$WORK/live2" | comm -z -23 - "$WORK/copy" > "$WORK/missing" || return 1
  if [ -s "$WORK/missing" ]; then
    echo "missing in backup: $(count "$WORK/missing") files" >&2
    return 1
  fi
  echo "files: $(count "$WORK/copy") in total, $(count "$WORK/fetch") new"
  rm -f "$WORK"/{live,live2,copy,drop,fetch,missing}
}

# 数据库导出好了、文件没备份成：数据库那份单独留着（chat-<日期>_<时分秒>.db-only.dump），恢复脚本不会把它当成完整的
if ! backup_files; then
  mv "$WORK/db.dump" "$OUT/chat-$STAMP.db-only.dump"
  rm -rf "$WORK"
  echo "[$(date -Is)] local backup FAILED: files not backed up, database kept as chat-$STAMP.db-only.dump" >&2
  exit 1
fi
mv "$WORK" "$OUT/batch-$STAMP"

# 只留最近 7 天（chat-*.dump、files-*.tar.gz 是 2026-12 以前的放法）；清掉以前失败留下的 .tmp
find "$OUT" -mindepth 1 -maxdepth 1 -type d -name 'batch-*' ! -name '*.tmp' -mtime +6 -exec rm -rf {} +
find "$OUT" -maxdepth 1 -type f \( -name 'chat-*.dump' -o -name 'files-*.tar.gz' \) -mtime +6 -delete
find "$OUT" -mindepth 1 -maxdepth 1 -name '*.tmp' -mmin +60 -exec rm -rf {} +
echo "[$(date -Is)] local backup done: batch-$STAMP, backups use $(du -sh "$OUT" | cut -f1)"
