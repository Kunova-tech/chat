#!/usr/bin/env bash
# 不停机换新版本（docs/runbook.md「部署怎么做到不停机」）。部署流程拉好镜像后在 deploy/ 里跑：
#   bash rollout.sh
# 后端和网页服务各做一遍：旧的照常服务，旁边先起一个新版本；新的通过检查了再停旧的。
# 新的起不来就删掉新的、旧的接着服务，脚本报错退出（部署算失败，网站不挂）。
# 数据库、Redis、LiveKit 只在配置或镜像变了时才重建（和以前的 docker compose up -d 一样）。
# 用哪几个 compose 文件看 .env 的 COMPOSE_FILE，这里的命令都不写 -f。
set -euo pipefail
cd "$(dirname "$0")"

# 新容器最多等这么久（秒）：后端平时七八秒，有数据库迁移时会久一些
WAIT_SECONDS=${ROLLOUT_WAIT_SECONDS:-180}
# 旧后端停下前最多给它这么久把手上的请求处理完（Spring 的优雅关闭默认等 30 秒）
STOP_SECONDS=40

log() { printf '[rollout] %s\n' "$*"; }

# 服务现在的容器（可能没有，也可能上次失败留下了不止一个）
containers() { docker compose ps -q "$1"; }

# 后端是不是准备好了：从网页服务的容器里（它有 wget）问新后端自己的 /actuator/health。后端镜像里没有 wget、curl
app_ready() {
  local id=$1 ip web
  ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$id" | awk '{print $1}')
  web=$(containers web | head -n 1)
  [ -n "$ip" ] && [ -n "$web" ] || return 1
  # 先存下来再找：直接接 grep -q 的话，grep 找到就退出，前面的命令写不进去报错，set -o pipefail 下整条算失败
  local out
  out=$(docker exec "$web" wget -q -T 3 -O - "http://$ip:8080/actuator/health" 2>/dev/null) || return 1
  [[ $out == *'"status":"UP"'* ]]
}

# 网页服务是不是准备好了：/healthz（Traefik 也看它）和首页都要回 200。4xx、5xx、超时 wget 都算失败，就接着等。
# 只有挂在 Traefik 后面时才走到这里（自己占 80/443 的直接换，见 roll），所以 80 端口不会跳转到 https
web_ready() {
  docker exec "$1" wget -q -T 3 -O /dev/null http://localhost:80/healthz 2>/dev/null \
    && docker exec "$1" wget -q -T 3 -O /dev/null http://localhost:80/ 2>/dev/null
}

# 容器上给 Traefik 看的标签，排好序（比较新旧容器用）
traefik_labels() {
  docker inspect -f '{{json .Config.Labels}}' "$1" | tr ',' '\n' | grep '"traefik\.' | sort || true
}

roll() {
  local svc=$1 ready=$2 old n new waited=0
  old=$(containers "$svc")
  if [ -z "$old" ]; then
    # 第一次装、或者之前被停掉了：没有旧的可以接着服务，直接起
    log "$svc: 还没有在跑的容器，直接启动"
    docker compose up -d --no-deps "$svc"
    return
  fi
  if [ -n "$(docker port "$(printf '%s\n' "$old" | head -n 1)")" ]; then
    # 占着主机端口（单独一台机器、Caddy 自己对外时的网页服务）：两个容器不能同时占 80/443，只能直接换，会停几秒
    log "$svc: 占着主机端口，不能新旧同时跑，直接换"
    docker compose up -d --no-deps "$svc"
    return
  fi
  n=$(printf '%s\n' "$old" | wc -l)
  log "$svc: 旧容器 $n 个，起一个新版本"
  # --no-recreate：旧的不动；多出来的那个按现在的配置（新镜像）建
  docker compose up -d --no-deps --no-recreate --scale "$svc=$((n + 1))" "$svc"
  new=$(containers "$svc" | grep -v -F -x -f <(printf '%s\n' "$old") || true)
  if [ -z "$new" ]; then
    log "$svc: 没有起来新容器"
    exit 1
  fi

  until "$ready" "$new"; do
    if [ "$(docker inspect -f '{{.State.Running}}' "$new")" != true ] || [ "$waited" -ge "$WAIT_SECONDS" ]; then
      log "$svc: 新容器 ${waited} 秒还没准备好，删掉它，旧的接着服务。新容器最后的日志："
      docker logs --tail 40 "$new" 2>&1 || true
      docker rm -f "$new" >/dev/null
      exit 1
    fi
    sleep 2
    waited=$((waited + 2))
  done
  log "$svc: 新容器准备好了（${waited} 秒）"

  if [ "$(traefik_labels "$new")" != "$(traefik_labels "$(printf '%s\n' "$old" | head -n 1)")" ]; then
    # 这次改了 Traefik 的标签（compose.traefik.yml）：新旧两个容器的标签对不上时，Traefik 认为这个服务配置冲突，
    # 整个网站回 404，所以不能一起跑，新的好了马上停旧的（会有一两秒 Traefik 还没切过来）
    log "$svc: Traefik 标签变了，新旧不能一起跑，马上停旧容器"
  elif [ "$svc" = web ]; then
    # 先给 Traefik 几秒发现新容器；再让旧容器的 /healthz 回 503（Caddyfile），
    # Traefik 下一次检查（每 2 秒）就不再往旧的送请求，这时再停，不会有请求落到停掉的容器上卡住
    sleep 5
    for id in $old; do docker exec "$id" touch /tmp/draining || true; done
    sleep 6
  fi

  log "$svc: 停旧容器"
  # 一个个停：后端先把手上的请求处理完；连在旧后端上的实时连接断开后会自己连到新的
  for id in $old; do
    docker stop -t "$STOP_SECONDS" "$id" >/dev/null
    docker rm "$id" >/dev/null
  done
}

# 别的服务（数据库、Redis、LiveKit）照旧：配置、镜像没变就什么都不做
others=$(docker compose config --services | grep -v -x -e app -e web || true)
[ -z "$others" ] || docker compose up -d --no-deps $others
roll app app_ready
roll web web_ready
log "完成"
docker compose ps --format '{{.Service}} {{.Image}} {{.Status}}'
# 新版本已经在跑了，删掉旧版本的镜像；清理出错不算部署失败
bash prune-images.sh || log "清理旧镜像出错了，不影响这次部署"
