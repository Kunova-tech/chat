# restore.sh 和 local-restore.sh 共用：数据库先恢复到旁边一个新库里，全都成功了才停一下网站、两个库换名字。
# 中间哪一步失败，网站都还在用原来的数据，不会用上只恢复了一半的库。原来的库留着，改名 <库名>_before_<时间>，确认没问题再删。
# 用之前要先 load_env，并且 set -euo pipefail。
NEW_DB="${POSTGRES_DB}_restoring"
OLD_DB="${POSTGRES_DB}_before_$(date +%Y%m%d%H%M%S)"
STAGE=prepare

admin_sql() {
  docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "${2:-postgres}" -qAtc "$1" < /dev/null
}

on_exit() {
  local status=$?
  [ "$status" -ne 0 ] || return 0
  case "$STAGE" in
    prepare)
      admin_sql "DROP DATABASE IF EXISTS \"$NEW_DB\"" || true
      echo "恢复失败：网站没有停，还在用原来的数据库" >&2 ;;
    swap)
      # 换名字是一个事务，没成就是一点没换
      docker compose start app || true
      admin_sql "DROP DATABASE IF EXISTS \"$NEW_DB\"" || true
      echo "恢复失败：没能换上恢复好的库，网站重新用原来的数据库" >&2 ;;
    swapped)
      echo "数据库已经换成恢复好的，但后端没能启动，看 docker compose logs app。原来的库是 $OLD_DB" >&2 ;;
  esac
}
trap on_exit EXIT

# 从标准输入读 pg_dump 的备份，恢复到新库里
load_new_db() {
  admin_sql "DROP DATABASE IF EXISTS \"$NEW_DB\""
  admin_sql "CREATE DATABASE \"$NEW_DB\" TEMPLATE template0"
  docker compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$NEW_DB" --exit-on-error --no-owner
}

# 恢复出来的库像样才往下走：有成功的数据库脚本记录、有用户
check_new_db() {
  local ok
  ok="$(admin_sql "SELECT (SELECT count(*) FROM flyway_schema_history WHERE success) > 0 AND (SELECT count(*) FROM users) > 0" "$NEW_DB")"
  [ "$ok" = t ] || { echo "恢复出来的数据库是空的" >&2; return 1; }
}

# 停后端、换名字、启动后端（只停这几秒）
swap_db() {
  STAGE=swap
  docker compose stop app
  admin_sql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$POSTGRES_DB', '$NEW_DB')" > /dev/null
  admin_sql "ALTER DATABASE \"$POSTGRES_DB\" RENAME TO \"$OLD_DB\"; ALTER DATABASE \"$NEW_DB\" RENAME TO \"$POSTGRES_DB\""
  STAGE=swapped
  docker compose start app
  echo "原来的数据库留着，叫 $OLD_DB。确认没问题以后删掉："
  echo "  docker compose exec postgres dropdb -U $POSTGRES_USER $OLD_DB"
}
