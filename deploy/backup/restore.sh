#!/usr/bin/env bash
# 把最新（或指定）备份恢复到当前环境：数据库 + 上传的文件。每月在 staging 演练一次。
#   sudo ./restore.sh                         恢复最新备份
#   sudo ./restore.sh <db快照> <files快照>     恢复指定快照（restic snapshots 查看）
# 要用 root 跑：上传的文件归容器里的 10001 用户，普通用户写不进去，root 恢复时会把属主一起还原。
set -euo pipefail
cd "$(dirname "$0")/.."
# 按 KEY=VALUE 读 .env（不当脚本执行，Windows 换行和带空格的值都没事），见 load-env.sh
source backup/load-env.sh
load_env .env
SNAPSHOT="${1:-latest}"
FILES_SNAPSHOT="${2:-latest}"

read -r -p "会覆盖 ${POSTGRES_DB} 数据库和 data/files 的现有数据，输入 yes 继续: " answer
[ "$answer" = "yes" ] || { echo "已取消"; exit 1; }

docker compose stop app
# 中途出错退出时也把后端重新拉起来，不让网站一直停着
trap 'docker compose start app' EXIT
restic dump --tag db "$SNAPSHOT" "$(restic ls --tag db "$SNAPSHOT" | grep '\.dump$' | head -1)" \
  | docker compose exec -T postgres \
    pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner
# 文件按备份时的绝对路径恢复（/opt/chat/data/files）
restic restore --tag files "$FILES_SNAPSHOT" --target /
echo "恢复完成：数据库 ${SNAPSHOT}，文件 ${FILES_SNAPSHOT}"
