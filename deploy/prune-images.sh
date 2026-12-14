#!/usr/bin/env bash
# 删掉服务器上旧版本的 chat 镜像（rollout.sh 换完版本后调用，也可以在 deploy/ 里手动跑：bash prune-images.sh）。
# 每次部署都拉一份新的前端、后端镜像，旧的不删会一直堆着（后端一份约 1.25 GB）。
# 每个镜像留最新的几个版本（默认 3 个，PRUNE_KEEP 可改），回滚到最近的版本不用重新拉；
# 正在用的版本不管排第几都不删。更早的版本要回滚时，重新跑那次提交的部署就会从 ghcr 拉回来。
# 只动 chat-backend、chat-frontend 这两个镜像，服务器上别的服务的镜像不碰。
set -euo pipefail
cd "$(dirname "$0")"

KEEP=${PRUNE_KEEP:-3}

log() { printf '[prune] %s\n' "$*"; }

# 现在 compose 里用的镜像，比如 ghcr.io/xxx/chat-backend:main-<提交号>
in_use=$(docker compose config --images | grep -E '/chat-(backend|frontend):' || true)
if [ -z "$in_use" ]; then
  log "compose 里没找到 chat 的镜像，不清理"
  exit 0
fi

removed=0
for image in $in_use; do
  repo=${image%:*}
  # docker images 按创建时间从新到旧列出
  n=0
  for tag in $(docker images --format '{{.Tag}}' "$repo"); do
    [ "$tag" = '<none>' ] && continue
    n=$((n + 1))
    [ "$repo:$tag" = "$image" ] && continue
    [ "$n" -le "$KEEP" ] && continue
    # 还有容器在用的话 docker rmi 会拒绝，跳过就行
    if docker rmi "$repo:$tag" >/dev/null 2>&1; then
      removed=$((removed + 1))
    else
      log "$repo:$tag 还在用，先留着"
    fi
  done
done
log "删了 $removed 个旧镜像"

# 没有名字的悬空镜像（同一个标签被重新拉过时留下的）
docker image prune -f >/dev/null || true
