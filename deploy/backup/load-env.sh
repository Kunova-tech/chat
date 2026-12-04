# 备份和恢复脚本用：读同目录上一层的 .env，把里面的值导出成环境变量。
# 不把 .env 当脚本执行（source），而是一行一行读 KEY=VALUE，规则和 docker compose 的 env 文件一样：
#   - 空行和 # 开头的行跳过；Windows 换行（行尾的 \r）去掉
#   - 值两边的一对双引号或单引号去掉（MAIL_FROM="Chat <you@example.com>"）；里面的空格、< >、$ 原样保留，不展开
# 这样 .env 照着 .env.example 写，不会因为一个没加引号的值让每晚的备份悄悄停掉。
load_env() {
  local file="$1" line key value
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in '' | '#'*) continue ;; esac
    key="${line%%=*}"
    value="${line#*=}"
    # 去掉 key 前后的空格（export KEY=... 的写法也认）
    key="${key#export }"
    key="$(printf '%s' "$key" | tr -d '[:space:]')"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    if [[ "$value" =~ ^\"(.*)\"$ ]] || [[ "$value" =~ ^\'(.*)\'$ ]]; then
      value="${BASH_REMATCH[1]}"
    fi
    export "$key=$value"
  done < "$file"
}
