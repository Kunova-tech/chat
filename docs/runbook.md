# 运维手册

## 第一次搭服务器

VPS 上的 compose 命令一律在 `/opt/chat/deploy` 里直接跑 `docker compose ...`，**不要写 `-f`**：用哪几个文件由 `deploy/.env` 里的
`COMPOSE_FILE` 决定，写了 `-f` 会丢掉 `compose.traefik.yml`，和别的服务共用 Traefik 时 web 起不来，网站下线。

1. （新 VPS 才做；和别的服务共用、已经有人管的机器跳过，防火墙和 sshd 不动）VPS 加固：建普通用户并加入 docker 组；`/etc/ssh/sshd_config` 里关掉密码登录和 root 登录；
   `ufw allow 22,80,443/tcp && ufw allow 443/udp && ufw enable`；装 `unattended-upgrades` 和 `fail2ban`。
2. 装 Docker 和 restic。
3. 建目录（`/opt` 归 root，要 sudo）。上传文件的目录交给容器里的后端用户 10001：
   `sudo install -d -o <部署用户> -g <部署用户> /opt/chat /opt/chat/data /opt/chat/data/desktop /opt/chat/data/backups && sudo install -d -o 10001 -g 10001 /opt/chat/data/files`。
4. 取代码。仓库是私有的，服务器用一把**只读**的部署钥匙拉代码（不用任何人的 GitHub 账号）：
   - 部署用户下生成：`ssh-keygen -t ed25519 -N "" -C "chat-vps deploy (read-only)" -f ~/.ssh/github_chat_deploy`，
     `~/.ssh/config` 加 `Host github.com` / `IdentityFile ~/.ssh/github_chat_deploy` / `IdentitiesOnly yes`；
     `ssh-keyscan -t ed25519 github.com >> ~/.ssh/known_hosts`，用 `ssh-keygen -lf` 看指纹，和 GitHub 文档公布的对一下。
   - 公钥（`.pub`）加到仓库 Settings → Deploy keys，**不勾** Allow write access（列表里显示 Read-only）。`ssh -T git@github.com` 回 `Hi Kunova-tech/chat!` 就通了。
   - 目录里已经有 `data/`，不能直接 clone，用 init + fetch：
     `cd /opt/chat && git init -q && git remote add origin git@github.com:Kunova-tech/chat.git && git fetch -q origin main && git checkout -q --detach FETCH_HEAD`。
   - 仓库在组织 Kunova-tech 下（2026-12-08 从个人账号转过去），组织设置里要允许 Deploy keys，不然这把密钥被停用。
   - 镜像在 `ghcr.io/kunova-tech`，是私有的：GitHub 部署时用那次运行自带的临时令牌在服务器上登录拉取（登录信息放在临时目录，拉完就删），
     服务器上不存令牌。自己在服务器上手动 `docker compose pull` 会被拒，要拉就重跑 GitHub 的 Deploy。
   以后由 GitHub 的部署脚本把它切到每次部署的提交（detached HEAD），**不要在服务器上 `git pull` 或改仓库里的文件**。
   记下提交号 `git rev-parse HEAD`，并在 GitHub Actions 里确认这个提交的 Deploy 运行中 `images` 已经成功（镜像推完了才拉得到）。
   正式环境用标签：`git fetch -q origin tag vX.Y.Z && git checkout -q --detach vX.Y.Z`，下一步的 `APP_TAG` 填 `vX.Y.Z`。
5. `cp deploy/.env.example deploy/.env && chmod 600 deploy/.env`，按注释填：`DOMAIN`、`REGISTRY`、`APP_TAG`（填 `main-<完整提交号>`，
   要和第 4 步取到的提交一致）、`COMPOSE_FILE`（见下面「单独一台还是共用」）、`POSTGRES_PASSWORD`（`openssl rand -hex 32`；
   只在数据库第一次启动时生效，以后要换得进 psql 用 `ALTER USER`）、VAPID（`.env.example` 里有生成命令）、`PUSH_SUBJECT`、
   发信 SMTP 和第一个管理员（下面两节）。核对时只看键名和长度，别把值打到屏幕上：`awk -F= '!/^#/ && NF{print $1, length($2)}' .env`。
6. 域名 A 记录指向 VPS。
7. `cd /opt/chat/deploy && docker compose pull && docker compose up -d`。
8. 在 GitHub Actions 里重跑最新那次 Deploy，确认自动部署这条路也通（推这个提交时 `/opt/chat` 还没建，那次会失败，不会自己重来）。
9. 备份：`restic init` 初始化备份仓库（另一台服务器或 S3 兼容存储，不能是这台 VPS 本身），**root 的** crontab（`sudo crontab -e`）加上
   `0 3 * * * /opt/chat/deploy/backup/backup.sh >> /var/log/chat-backup.log 2>&1`，`sudo deploy/backup/backup.sh` 手动跑一次，
   再 `sudo deploy/backup/restore.sh` 演练一次。要用 root：上传的文件归容器里的 10001 用户、权限 600，普通用户读不到也写不进。
   **备份做好之前不要让员工开始用。**
   还没有 VPS 以外的存储时先用方案 A（chat.kunzzgroup.com 现在就是这样）：
   - VPS 商的自动备份或快照要开着（Hostinger 面板里看），整台机器坏了靠它；
   - 每晚在这台机器上导出数据库、打包上传的文件，各留 7 天，防误删和误操作。**部署用户的** crontab（`crontab -e`，不用 root）加上
     `15 2 * * * /opt/chat/deploy/backup/local-backup.sh >> /opt/chat/data/backups/local-backup.log 2>&1`，
     手动跑一次 `deploy/backup/local-backup.sh`，看 `/opt/chat/data/backups/` 里有当天的 `chat-<日期>.dump` 和 `files-<日期>.tar.gz`。
   方案 A 和 VPS 在同一个机房，有条件时仍要换成上面的 restic。
10. 留意硬盘：上传的文件存在这台 VPS 上，用到 70% 时考虑扩容或把文件存储切到对象存储（ADR-0008）。
    员工的头像照片也在这里：`deploy/compose.prod.yml` 里 `CHAT_AVATARS_ROOT` 设成 `/var/lib/chat/files/avatars`，就是文件卷里的
    `avatars` 子目录，跟着上传的文件一起备份（restic 和方案 A 都包括），不用另外挂载。要把 `CHAT_AVATARS_ROOT` 改到别处，
    那个目录必须挂载到主机上（属主 10001）并加进备份，否则重新部署后头像就没了。
11. UptimeRobot 监控 `https://<域名>/actuator/health`。
12. 桌面版：按下面「发布桌面版新版本」打包、把安装包放到 `/opt/chat/data/desktop/`。不放的话网页上不会出现「下载 Windows 版」。

### 单独一台还是和别的服务共用（Traefik）

- **单独一台**：`COMPOSE_FILE=compose.prod.yml`。web（Caddy）占 80/443，自己申请和续期证书。
- **80/443 已经被 Traefik 占着**（比如 Hostinger 自带的 Traefik，n8n 等服务挂在它后面）：
  `COMPOSE_FILE=compose.prod.yml:compose.traefik.yml`。web 不开主机端口，Traefik 按容器标签把域名的 HTTPS 转过来、证书由 Traefik 申请；
  每个容器有内存上限。要求 Traefik 开着 docker provider、跑在 host 网络（能直接连到容器 IP，Hostinger 的就是这样；不是的话要让 web
  加入 Traefik 的网络，见 `compose.traefik.yml` 开头的注释）。入口和证书解析器默认叫 `websecure`、`letsencrypt`，
  名字不同就在 `.env` 里设 `TRAEFIK_ENTRYPOINT`、`TRAEFIK_CERTRESOLVER`。不改 Traefik、nginx 和别的容器的配置。
  - Traefik 3 默认 60 秒内要读完一个请求。网页超过 8 MB 的文件分片传（一块 1–16 MB，按网速调），每块都在 60 秒内，所以大文件（最多 2 GB）不受影响；
    只有老版本网页、安卓外壳分享进来的文件还是一个请求传（最多 100 MB），网很慢时可能失败。真要放宽得改 Traefik 的启动参数
    （`--entrypoints.websecure.transport.respondingTimeouts.readTimeout=300s`），会影响同一个 Traefik 后面的所有服务，先和服务器管理员商量。
  - 装好后检查：`docker compose config` 里 web 没有 `ports`、有 `traefik.` 标签；`https://<域名>/actuator/health` 通；
    聊天页开着几分钟不出现「重新连接中」（WebSocket 握手要返回 101）；故意登录失败一次，
    `docker compose exec redis redis-cli --scan --pattern 'chat:limit:*'` 里是自己的公网 IP，不是 172.x 这类内网地址。
- 退回去：`cd /opt/chat/deploy && docker compose down`。数据卷还在；加 `-v` 会删掉数据库，别加。

## 管理员

两种管理员（ADR-0025）：

- **公司管理员**（接口里的角色值叫 `superadmin`，界面叫「管理员」）：在 `/admin` 里管自己公司的员工和团队：添加员工、改名和邮箱、
  重发临时密码或发重设密码链接、停用和恢复、指定或取消管理员。看不到、管不了别的公司。新人不能自己申请，都由管理员添加（ADR-0024）。
- **超级管理员**（`users.platform_admin`）：左边栏「公司」（`/platform`）里开新公司、停用和恢复公司、给各家公司加管理员、重发临时密码。
  看得到每家公司的名称、人数、管理员的名字和邮箱，看不到员工名单和聊天。他本人是 kunzz 的账号，在 kunzz 里照常聊天、管理。

- **第一个管理员和超级管理员（正式环境）**：
  - `SPRING_PROFILES_ACTIVE=prod`（`deploy/compose.prod.yml` 里已经写好）：关掉开发用的管理员 `admin@chat.test`
    （prod 配置里 `chat.dev-admin.enabled` 是 false，就算误设成 true，代码在 prod 下也不建）。
  - 在 `deploy/.env` 里设 `PLATFORM_ADMIN_EMAIL=管理员的邮箱` 和 `PLATFORM_ADMIN_NAME=真名`（名字沿用以前的，不用改）。
    它们管两件事，分开看，**都只在缺人时**起作用：
    - kunzz 没有能用的管理员：这个邮箱已经有 kunzz 里能用的账号，就把它设成管理员；没有账号，就在 kunzz 新建一个
      （没有密码，设密码链接发到这个邮箱，72 小时有效）。
    - 哪家公司都没有能用的超级管理员：把这个邮箱的账号（任何公司的）设成超级管理员；没有账号就按上面新建，同时是超级管理员。
    都不缺时启动什么都不做，也不会把取消了管理员身份的人再设回去。
  - 这个账号还没设密码、链接过期了或者邮件没发出去，下次启动会再发一封（所以先配好 SMTP；发不出去就修好再重启一次）。
    日志只写用户 id 和 `mailSent`，不写邮箱。
  - 改完在 `deploy/` 里 `docker compose up -d` 重启后端。`PLATFORM_ADMIN_USERNAME` 不用了，`.env` 里还有的话删掉。
- **所有管理员都进不来了（恢复办法）**：管理员都被停用或取消了，或者唯一的管理员忘了邮箱。
  把 `PLATFORM_ADMIN_EMAIL`（和 `PLATFORM_ADMIN_NAME`）设成要当管理员的人的邮箱，重启后端：有账号的恢复成能用的管理员，没有账号的新建，
  设密码链接发到这个邮箱。恢复好以后可以留着这两个变量，库里有管理员时它们不起作用。不用手写 SQL。
- **再加超级管理员**：超级管理员在管理后台员工的「管理」里打开「超级管理员」开关（只能是自己公司的人），也能在那里取消别人的（不能取消自己）。
- **超级管理员进不来了（恢复办法）**：超级管理员被停用、删除，或者忘了邮箱（界面上不能取消自己，所以一般不会没有超级管理员）。把 `PLATFORM_ADMIN_EMAIL` 设成要当超级管理员的人的邮箱（任何公司里能用的账号都行），重启后端：
  库里没有能用的超级管理员时，这个账号就成了超级管理员（日志 `No active super admin; made user … a super admin from PLATFORM_ADMIN_EMAIL`，只写用户 id）。
  已经有能用的超级管理员时不起作用。撤掉某个超级管理员在界面上做（见上一条）。
- **开发和 e2e**：后端启动时自动建 kunzz 里的管理员 `admin@chat.test`，它同时是超级管理员（每次启动都设回去）。
  密码第一次启动时随机生成，写在 `backend/data/dev-admin.properties`（已被 .gitignore，不要提交、不要贴到聊天里），
  以后每次启动都把账号的密码设回这个文件里的值。删掉这个文件，下次启动换一个新密码。
  e2e 和种子脚本读这个文件登录；后端测试用的是 `backend/build/test-dev-admin.properties`。
- **有人收不到临时密码，或者过期了**：临时密码 72 小时有效。管理员在他的「管理」里点「重发临时密码」，旧的作废、拿旧的登录着的设备退出；
  本人在登录页点「忘记密码」也行（发 1 小时的重设链接，设好就不用再改）。管理员改了还没换过密码的人的邮箱，新的临时密码发到新邮箱；
  换过密码的人密码不变，旧邮箱收到一封通知。没有密码的老账号点「忘记密码」收到的是设密码链接（72 小时、只能用一次）。
- **入职日、同一个办公室 IP**：忘记密码按 IP 每小时 30 封邮件，登录失败也按 IP 计数（20 次锁 15 分钟）。管理员添加员工的邮件只按收件人算。
  一个办公室的人都从同一个公网 IP 出去，集中登录时可能回 429「尝试次数太多」。确认不是有人在乱试以后，清掉限流计数：
  在 `deploy/` 里 `docker compose exec redis sh -c "redis-cli --scan --pattern 'chat:limit:*' | xargs -r redis-cli DEL"`。

## 配置发信 SMTP

添加员工、重发临时密码、发重设密码链接、忘记密码都要发邮件。开发时发到 Mailpit（不用配）；正式环境用自己的邮箱账号。
账号和密码只写在 VPS 上的 `deploy/.env`（`chmod 600`），不要进仓库、不要贴到聊天里。
`deploy/.env.example` 里有这几项的空位，`compose.prod.yml` 会把它们传给后端容器。

Gmail 的例子（先在 Google 账号里开两步验证，再建一个「应用专用密码」，填它，不是登录密码）：

```
MAIL_HOST=smtp.gmail.com
MAIL_PORT=587
MAIL_USER=你的地址@gmail.com
MAIL_PASSWORD=应用专用密码
MAIL_SMTP_AUTH=true
MAIL_STARTTLS=true
MAIL_SSL=false
MAIL_FROM="Chat <你的地址@gmail.com>"
```

`MAIL_FROM` 的地址必须就是这个 Gmail 地址，否则 Gmail 会改掉发件人或直接拒收。值里有空格和 `< >`，要用双引号括起来；
值里有 `$` 的（比如有的密码）用单引号括起来。应用专用密码 Google 显示成四组，粘贴时去掉中间的空格。
`.env` 用 LF 换行（在 Windows 上改过的话存成 LF），备份脚本和 docker compose 都按 `KEY=VALUE` 一行一行读。

域名邮箱（比如 Hostinger）一样填：换成它给的 SMTP 主机和端口，`MAIL_USER` 通常是完整邮箱地址，`MAIL_FROM` 用同一个邮箱。

- 587 端口：`MAIL_STARTTLS=true`、`MAIL_SSL=false`（和上面 Gmail 一样）。
- 465 端口：`MAIL_SSL=true`、`MAIL_STARTTLS=false`（一连上就加密）。端口和这两项对不上，每封邮件都会等 10 秒超时、发不出去。

改完重启后端：在 `deploy/` 里 `docker compose up -d`。
邮件发不出去时，管理后台的操作照样生效，界面会提示「邮件没发出去」，修好配置后点「发设置密码链接」。

## 通话（LiveKit）

语音、视频通话和共享屏幕走自己搭的 LiveKit（`deploy/compose.prod.yml` 的 `livekit` 服务，配置 `deploy/livekit.yaml`，镜像固定 `v1.9.0`，和开发用的一致）。
设计见 ADR-0022。后端发入场券、收 LiveKit 的 webhook（在容器网络里走 `http://app:8080/api/livekit/webhook`）。

**没配时什么样**：`.env` 里 `LIVEKIT_*` 三项留空（或根本没写）时，部署照常成功、聊天正常用；点通话后端回 503 `calls_unavailable`，
界面提示「通话功能还没开通」。`livekit` 容器没有密钥会一直重启（日志里写 `Could not parse keys`），不影响别的容器；填好密钥再 `up -d` 就好了。
`app` 不依赖 `livekit`。反过来，**不能用开发用的 `devkey` / `secret`**：prod 配置发现它们会拒绝启动（报错只写是哪一项，不写值）。

### 开通步骤

1. **DNS**：加两条 A 记录，都指向服务器的公网 IP（和聊天的域名同一个）：`rtc.<域名>`（通话的信令）和 `turn.<域名>`（TURN over TLS，给只放行 443 的网络）。都不是网页。
2. **防火墙**：放行这四项：`7881/tcp`、`7882/udp`、`3478/udp`、`50000-50019/udp`（TURN 转发媒体用，livekit.yaml 里固定成这一段，20 个够 20 人）。80/443 不用动。
   - 真正起作用的是 **Hostinger 控制台的防火墙**。Docker 发布的端口会绕过服务器上的 ufw，在 ufw 里放行或不放行都管不到它们，别以为在 ufw 里关了就安全。
   - 5349（TURN over TLS）不发布到主机，只在容器网络里给 Traefik 连，不用放行。
3. **密钥**：在服务器的 `deploy/` 里生成两个值，直接写进 `.env`（不要显示出来，不要贴到聊天里）：
   ```bash
   sed -i "s|^LIVEKIT_API_KEY=.*|LIVEKIT_API_KEY=$(openssl rand -hex 16)|; s|^LIVEKIT_API_SECRET=.*|LIVEKIT_API_SECRET=$(openssl rand -hex 32)|; s|^LIVEKIT_URL=.*|LIVEKIT_URL=wss://rtc.$(grep '^DOMAIN=' .env | cut -d= -f2)|" .env
   ```
   （`.env` 里没有这三行时先照 `.env.example` 加上空的三行。密钥生成后别换，换了要同时重启 `app` 和 `livekit`，进行中的通话会断。）
4. **启动**：`cd /opt/chat/deploy && docker compose up -d`（不写 `-f`）。Traefik 会给 `rtc.<域名>` 和 `turn.<域名>` 申请证书，要等 DNS 生效，可能要几分钟。
5. **试一下**（四种网络都要试，别只在办公室 Wi-Fi 上试）：
   - 两台设备同一个 Wi-Fi：私聊点「语音通话」，接通后两边能听到；再试视频和共享屏幕。
   - 一台用**手机流量**（运营商的 NAT 常常不能直连，会用到 TURN 的 UDP 3478 和 50000-50019）。
   - 一台连一个**挡掉 UDP** 的网络（公司网，或用手机热点加防火墙规则模拟）：能通说明走了 TURN over TLS（443）或 7881/tcp。
   - 通话中看浏览器 `chrome://webrtc-internals`，选中的候选类型 `relay` 就是走了 TURN。

### 各种网络怎么连上

1. 直连 `7882/udp`：大多数家庭和办公室网络。
2. 直连 `7881/tcp`：UDP 不通、但能连任意 TCP 端口的网络（LiveKit 的 ICE-TCP）。
3. TURN `3478/udp`（转发用 `50000-50019/udp`）：直连不通的 NAT、手机网络。
4. TURN over TLS `turn.<域名>:443`：只放行 443 的严格防火墙，也是最后的退路。
没有任何出口能到 443 的网络，通话就连不上，这个做不到。

### 看是不是健康

- `curl https://rtc.<域名>` 返回 `OK`：信令通了（证书、Traefik、livekit 都在）。
- `docker compose ps` 里 `livekit` 是 `Up`，不是一直 `Restarting`。
- `docker compose logs --tail 50 livekit`：有 `starting LiveKit server`、`Starting TURN server`；没有 `could not validate external IP` 这类警告。
- 后端日志（`docker compose logs app`）里 `/api/livekit/webhook` 回 200；回 401 说明 `app` 和 `livekit` 的密钥对不上（两边都从 `.env` 的同一对值来，改了要都重启）。
- 点通话提示「通话功能还没开通」（接口回 503 `calls_unavailable`）：`.env` 里 `LIVEKIT_URL`、`LIVEKIT_API_KEY`、`LIVEKIT_API_SECRET` 有空的，或者改了没 `up -d`。

### 连不通先查什么

1. **页面提示连不上通话服务器**：先 `curl https://rtc.<域名>`。不通就查 DNS、证书（Traefik 日志）、`.env` 里 `LIVEKIT_URL` 是不是 `wss://rtc.<域名>`。
2. **能连上但没声音 / 一直「连接中」**：多半是 UDP 不通。查 `7882/udp`、`3478/udp`、`50000-50019/udp` 在 Hostinger 防火墙放行了没有（`7881/tcp` 是备用）。
3. **`use_external_ip` 拿到的地址不对**：`docker compose logs livekit | grep -i "external|node ip"`，里面的地址应该是服务器的公网 IP。
   拿不到（VPS 出口被限制）时，在 `livekit.yaml` 的 `rtc` 里加 `node_ip: <服务器公网 IP>`（并把 `use_external_ip` 改成 `false`），再 `up -d`。
4. **只有某些网络不行**（公司网、手机热点）：看 TURN。日志里要有 `Starting TURN server`；`3478/udp` 和 `50000-50019/udp` 要从外面通；
   只放行 443 的网络要靠 `turn.<域名>`：DNS 要解析到服务器、Traefik 要给它发了证书（`docker compose logs` 看不到，看 Traefik 的日志），`LIVEKIT_TURN_DOMAIN` 在 compose 里是 `turn.<域名>`。
5. **通话结束后一直算「进行中」**：webhook 没到后端，见上面的 401 / 网络；后端每 5 秒会把「60 秒没人连上」的通话结束，其余靠 webhook 的房间关闭事件。
   漏了 webhook（部署时后端在重启）的通话，后端每分钟问一次 livekit 房间里还有没有人（`LIVEKIT_API_URL`，compose 里默认 `http://livekit:7880`），
   空了就结束。后端日志里有 `LiveKit room check failed` 说明问不到（地址或密钥不对），这时只能等有人再加入、挂断。
6. 单独一台（`COMPOSE_FILE=compose.prod.yml`，Caddy 占 80/443）没有 Traefik 标签，`rtc.<域名>` 的信令和 `turn.<域名>` 的 TLS 转发要自己在 Caddy 里配（后者要 caddy-l4 之类的插件）；目前只有 Traefik 的写法（`compose.traefik.yml`）。

内存：`livekit` 限 1 GB（`compose.traefik.yml`），20 人的会议够用。

## Office 文件预览（Gotenberg）

「文件」页在页面里看 Word、Excel、PPT 时，后端把文件交给 `docs` 容器（`gotenberg/gotenberg:8`，里面是 LibreOffice）转成 PDF（ADR-0028）。

- 正式环境：`deploy/compose.prod.yml` 里的 `docs` 服务，只在内部网络，后端经 `CHAT_PREVIEW_URL`（默认 `http://docs:3000`）连它。
  内存上限 1.5 GB，转 50 次重启一次 LibreOffice。部署脚本照常把它起起来，不用另外操作。服务器上已有别的服务的 Gotenberg 容器，不要动它。
- 开发：`docker compose -f deploy/compose.dev.yml up -d docs`（本机 3100 端口）。没起时 Office 文件的预览显示「预览服务暂时不能用」，别的不受影响。
- 转好的 PDF 存在文件目录里，跟着文件一起备份；原文件删了它也删。
- 看它在不在：服务器上 `docker compose ps docs`；日志 `docker compose logs --tail 50 docs`（日志里没有文件内容，只有请求）。

## 视频封面（ffmpeg）

上传视频时后端用 ffmpeg 截第 0.1 秒那一帧当封面（按手机拍的方向转正，缩到最长边 480），同时量出画面尺寸和时长（表 `attachments` 的 `video_ms`），
聊天里的相册、「媒体」页、文件页直接显示封面图（`VideoPosters`）。

- 后端镜像（`backend/Dockerfile`）里装了 Ubuntu 的 ffmpeg，这一层大约 485 MB，放在复制程序之前，第一次部署下载一次，以后复用。
- 同时最多截两个，一个最多等 30 秒；截不出来（ffmpeg 不在、视频坏了、超时）就没有封面，前端照旧现画第一帧，上传不受影响。
  日志里是 `video.poster_*`（不记文件名），找不到 ffmpeg 时启动后第一次上传视频会记一条 `video.posters_off`。
- 只对这个功能上线以后传的视频做，老视频不补。
- 开发：本机一般没装 ffmpeg，就没有封面；要试可以装一个放进 PATH，或者用 `CHAT_FFMPEG` 指到 ffmpeg.exe。

### 视频的播放版（像 Teams：看的是压缩版，下载是原片）

网页和 App 上传视频都传原片（以前网页、App 在上传前先压成 720p，原片就没了）。后端在后台用同一个 ffmpeg 转一份播放版（`VideoPlays`）：
长边 1280、H.264 约 2.5 Mbps、最多 30 帧、AAC 128k，`+faststart`。聊天里播放走 `/api/files/{id}/play`，网盘预览走 `/api/drive/items/{id}/play`，下载还是原片。

- 排队记在 `attachments.play_state`（V57）和 `drive_items.play_state`（V58，先转聊天的，再转网盘的）：`pending` 等着转，`done` 转好了（`play_key`、`play_size`），`skipped` 不用转，`failed` 转不出来；
  后两种和还在排队的都播原片。重启、部署后过一分钟接着转没转完的。
- 不转的：720p 以内、码率不高的 H.264；1080p 但已经压得很小、转了省不到两成的。别的编码（iPhone 的 HEVC、webm）就算小也转，为了各个浏览器都能放。
- 一次只转一个，ffmpeg 用 `CHAT_VIDEO_TRANSCODE_THREADS` 个线程（默认 2），用 `nice -n 10` 跑，服务器上别的服务优先。
  一分钟 1080p 大约要几十秒到一两分钟；最多等视频长度的 5 倍（至少 10 分钟），超时算 `failed`。
- 空间：每个转过的视频多存一份，大约一分钟 19 MB，不算进网盘空间。删消息、删会话、删网盘文件、删公司时播放版跟着删。
- 网盘只给现在这一版转：传新版本、恢复旧版本时旧的播放版删掉、重新转；看旧版本放的是原片。聊天里的视频存进网盘时转好的播放版跟着复制；网盘的视频发到聊天会再转一次。
- 日志：`video.play_done id= size= play_size= ms=`、`video.play_failed id= reason=`（不记文件名）。
  看排队：`SELECT play_state, count(*) FROM attachments WHERE play_state IS NOT NULL GROUP BY 1;`（网盘把 `attachments` 换成 `drive_items`）
- 只对上线以后传的视频做，老视频不补。

## 安卓 App 的推送（Firebase 和华为）

App 关着时新消息靠推送：有谷歌服务的手机走 Firebase（FCM），华为、荣耀手机走华为推送（Push Kit）。
两边都没配时 App 照常能用，只是收不到通知，「通知」设置里会写「推送还没配置好」。账号由你自己在两家的控制台里建。

App 有两个包名，两家控制台里都要登记：正式版 `app.chat.mobile`，开发版 `app.chat.mobile.dev`（「Chat 开发版」，连本机 Vite）。

### Firebase（谷歌）

1. Firebase 控制台建一个项目（或用已有的），「添加应用 → Android」，包名填上面两个（建两次）。
2. 下载 `google-services.json`（一个文件里有两个包名），放到 `mobile/android/app/google-services.json`。已经在 .gitignore 里，不要提交。
   放好后重新打包，App 才会用 FCM。正式版打包（`npm run dist`）缺了这个文件会直接停下。
3. 「项目设置 → 服务账号 → 生成新的私钥」，下载服务账号 JSON。这是后端发推送用的钥匙，等于密码：不要提交、不要贴到聊天里。
   - 开发电脑：放到 `backend/data/fcm-service-account.json`（`FCM_CREDENTIALS_FILE` 的默认位置），重启后端。
   - 服务器：放到 `/opt/chat/data/secrets/fcm-service-account.json`，目录和文件归容器里的 app 用户（uid 10001）：
     `sudo install -d -m 700 -o 10001 -g 10001 /opt/chat/data/secrets`，复制进去后
     `sudo chown 10001:10001 <文件> && sudo chmod 600 <文件>`，在 `deploy/` 里 `docker compose up -d`。
   这个文件不在每晚备份里；丢了在控制台再生成一个就行（旧的可以在控制台里删掉）。
4. 后端日志里没有 `FCM service account file not found` 就是读到了。

### 华为推送

1. 华为开发者联盟注册账号（企业或个人都行），AppGallery Connect 里「我的项目 → 添加项目」，项目里添加应用，包名同上（建两个应用）。
2. 每个应用里打开「推送服务（Push Kit）」，在「项目设置 → 常规」里填 SHA-256 证书指纹（发布签名的指纹；开发版用调试签名的指纹）。
3. 记下「应用信息」里的 **App ID** 和 **Client Secret**（推送服务端用的是应用级别的这两个）。
   - App 打包时要 App ID：写在 `mobile/android/hms.properties`（`hmsAppId=...`，已在 .gitignore 里），或打包前设环境变量 `HMS_APP_ID`。
   - 后端要 App ID 和 Client Secret：开发时设环境变量 `HMS_APP_ID`、`HMS_CLIENT_SECRET` 再启动 bootRun；
     服务器上写进 `deploy/.env` 的同名两项，`docker compose up -d`。
   - 正式版和开发版是两个华为应用，ID 不一样；服务器只配正式版的。
4. 后端日志里没有 `Huawei Push Kit app id or secret not set` 就是读到了。
5. 还没在华为真机上验证过（开发时只有模拟器）。第一次装到华为手机上时要试：通知能到、点开进对应的聊天、App 开着时不弹；
   在电脑上读过后手机上的通知会不会自己消失（华为的通知是系统代为显示的，外壳可能清不掉，清不掉就在这里记下来）。

### 试一下

App 里点顶部的头像 →「通知」：显示「这台设备会收到通知」后点「发一条测试通知」。把 App 切到后台，让同事给你发私聊，
通知栏应该出现一条；点开直接进那个聊天，在电脑上读过之后手机上的通知会自己消失。

## iPhone App 的推送（APNs，服务器这边）

iPhone 的新消息、来电靠苹果的推送（APNs，ADR-0031）：每台 iPhone 登记两个 token，`apns`（新消息、已读、取消来电）和 `apns_voip`（只有来电）。
发什么见 `docs/events.md`「原生推送（iPhone）」。没配时 App 照常能用，只是收不到通知和来电，别的功能不受影响。

1. Apple 开发者后台「Certificates, Identifiers & Profiles → Keys」，新建一个钥匙，勾上 **Apple Push Notifications service (APNs)**，
   下载 `.p8` 文件（只能下载一次），记下页面上的 **Key ID**；右上角账号名下面的是 **Team ID**。
   这个 .p8 等于密码：不要提交、不要贴到聊天里。一个钥匙正式服务器和测试服务器（sandbox）都能用，VoIP 推送也用它。
2. 放钥匙：
   - 开发电脑：放到 `backend/data/apns-key.p8`（`APNS_KEY_FILE` 的默认位置），设环境变量 `APNS_KEY_ID`、`APNS_TEAM_ID` 再启动 bootRun。
   - 服务器：和 FCM 的服务账号文件放在一起，`/opt/chat/data/secrets/apns-key.p8`（目录的建法见上面 Firebase 第 3 步），
     `sudo chown 10001:10001 <文件> && sudo chmod 600 <文件>`；`deploy/.env` 里填 `APNS_KEY_ID`、`APNS_TEAM_ID`，在 `deploy/` 里 `docker compose up -d`。
     容器里的路径 `/run/chat-secrets/apns-key.p8` 已经写在 `compose.prod.yml` 里。
   - `APNS_TOPIC` 是 App 的 Bundle ID，默认 `app.chat.mobile`，不用设；来电的 VoIP 推送自动用 `app.chat.mobile.voip`。
3. 后端日志里没有 `APNs key file not found` 和 `APNs key ID, team ID or topic not set` 就是读到了。
4. 发送失败时日志是 `APNs send returned <状态码> <原因>`（不记 token）：`BadDeviceToken` 多半是开发版 App 的 token（登记时带 `sandbox: true`
   的才发到苹果测试服务器）；`InvalidProviderToken` 是 Key ID / Team ID 和 .p8 对不上；410 的设备自动删掉。
   这个文件不在每晚备份里；丢了在开发者后台作废旧的、再建一个。

## iPhone App 第一次准备（苹果账号、证书、GitHub Secrets）

没有 Mac，iPhone App 在 GitHub 的 macOS 机器上打包、上传 TestFlight（`.github/workflows/ios.yml`，ADR-0031）。
下面这些只做一次（证书一年到期时重做第 3、4 步）。都要登录苹果账号，由用户自己点；下载的文件放在仓库外面，和安卓签名密钥一样保管。

1. **开发者账号**：developer.apple.com 注册 Apple Developer Program（每年 99 美元）。公司名义要先拿邓白氏编码（D-U-N-S），等一两周。
2. **App ID**：「Certificates, Identifiers & Profiles → Identifiers」新建 App ID，Bundle ID 填 `app.chat.mobile`（Explicit），
   勾上 **Push Notifications** 和 **Time Sensitive Notifications**。VoIP 推送不用另外勾，用的是同一个推送权限。
3. **发布证书**（没有 Mac，用 Git Bash 里的 openssl 生成证书请求）：
   ```bash
   mkdir -p /c/chat-keys/ios && cd /c/chat-keys/ios
   openssl genrsa -out dist.key 2048
   openssl req -new -key dist.key -out dist.csr -subj "/emailAddress=你的苹果账号邮箱/CN=Chat Distribution/C=MY"
   ```
   在「Certificates」新建 **Apple Distribution**，上传 `dist.csr`，下载 `distribution.cer`，再合成 .p12（会问一个密码，记下来）：
   ```bash
   openssl x509 -inform DER -in distribution.cer -out dist.pem
   openssl pkcs12 -export -legacy -inkey dist.key -in dist.pem -out dist.p12
   ```
   （`-legacy` 让 macOS 的钥匙串认得；老版本 openssl 没有这个选项就去掉。）
4. **描述文件**：「Profiles」新建 **App Store Connect** 类型，选 `app.chat.mobile` 和上一步的证书，名字比如 `Chat App Store`，下载 `.mobileprovision`。
5. **App Store Connect**（appstoreconnect.apple.com）：「我的 App → 新建 App」，平台 iOS，Bundle ID 选 `app.chat.mobile`，SKU 随便填（比如 `chat-mobile`）。
   「用户和访问 → 集成 → App Store Connect API」新建一个密钥，角色选 **App 管理**，下载 `.p8`（只能下一次），记下 **Key ID** 和页面上的 **Issuer ID**。
6. **推送密钥**：见上一节「iPhone App 的推送（APNs，服务器这边）」，放到服务器上。
7. **GitHub Secrets**（仓库 → Settings → Secrets and variables → Actions）。仓库是公开的，但 Secrets 不会出现在日志和分叉里。
   base64 在 Git Bash 里用 `base64 -w0 文件 > 文件.txt`，打开 .txt 整段复制：

   | Secret | 内容 |
   |---|---|
   | `IOS_DIST_CERT_P12` | `dist.p12` 的 base64 |
   | `IOS_DIST_CERT_PASSWORD` | 第 3 步合成 .p12 时设的密码 |
   | `IOS_PROFILE` | `.mobileprovision` 的 base64 |
   | `APPLE_TEAM_ID` | Team ID（10 位） |
   | `ASC_KEY_ID` / `ASC_ISSUER_ID` | 第 5 步的 Key ID、Issuer ID |
   | `ASC_KEY_P8` | 第 5 步 `.p8` 的 base64（不是推送用的那个） |

   复制完删掉那些 .txt。再在 Variables 里加 `IOS_TESTFLIGHT` = `on`：每月 1 号自动上传一版（TestFlight 的版本 90 天过期）。
8. **第一版**：按下面「发布 iPhone 新版本」。

## 发布 iPhone 新版本

1. 版本号和安卓同一个：改 `mobile/package.json` 的 version（按「安装包的版本号怎么定」），提交、推到 main。
2. GitHub → Actions → **iOS** → Run workflow（勾着 upload）。大约 10–20 分钟；失败时看日志里中文写的那一步。
   构建号用工作流的运行次数，每次上传自动变大。
3. 上传后几分钟到半小时，App Store Connect 的 TestFlight 里出现这一版（「正在处理」→ 可以测试）。
4. **第一次**：TestFlight →「外部测试」新建一个组（比如「公司同事」），加入这个版本，提交 Beta 审核（一般一天内）。
   审核要一个能登录的测试账号：在管理后台给苹果审核建一个员工账号，填在「测试信息」里，审核过后可以停用。
   审核通过后在这个组里打开**公开链接**，复制下来。以后同一个大版本的新构建一般不用再审。
5. 服务器上写 `/opt/chat/data/ios/latest.json`，网页版在 iPhone 的 Safari 里就会显示「安装 iPhone App」：
   ```json
   { "version": "0.12.0", "testflightUrl": "https://testflight.apple.com/join/公开链接后面那段" }
   ```
   改版本号时更新 `version`；链接不变。
6. 同事那边：App Store 装 TestFlight → 在 iPhone 的 Safari 打开网站点「安装 iPhone App」（或者直接打开公开链接）→ 安装。
   以后有新版本 TestFlight 会提醒，点更新。第一次打开 App 要允许通知（不然收不到新消息，来电照样会响）。
7. 手动检查（来电、推送只能在真 iPhone 上试，至少要一台 iPhone 加一台别的设备）：锁屏时来电、App 被划掉后来电、正在用别的 App 时来电、
   免打扰（设置里的免打扰）时来电（只弹不响）、在来电界面上接听（打开 App 进通话）和拒绝（对方看到已拒绝）、对方先挂、
   在电脑上先接了（iPhone 的来电界面消失）、新消息通知、在电脑上读过后 iPhone 的通知消失。
   有问题让同事在「更多 → 导出 App 日志」把日志发过来。

## 第一个管理员（新服务器）

1. 第一次启动后端时 Flyway 会建好公司 `kunzz`（V8 脚本），不用手动建。别的公司由超级管理员在「公司」页开（见下面「开一家新公司」）。
2. `SPRING_PROFILES_ACTIVE=prod` 已经在 `deploy/compose.prod.yml` 里写好（关掉开发用的 `admin@chat.test`），不用设。
   先配好 SMTP（上一节）：第一个管理员的设密码链接靠邮件送到。
3. 在 `deploy/.env` 里设管理员的邮箱和真名：
   ```
   PLATFORM_ADMIN_EMAIL=管理员的邮箱
   PLATFORM_ADMIN_NAME="HONG MING SOON"
   ```
   `DOMAIN` 也要填对：邮件里（设密码链接）的网址是 `https://<DOMAIN>`（compose 里的 `PUBLIC_URL`）。
4. 启动（或重启）后端。全新的数据库：自动建好这个账号（kunzz 的管理员，也是超级管理员，没有密码），设密码链接发到那个邮箱，日志里有一行
   `First admin created from PLATFORM_ADMIN_EMAIL: user …, superAdmin=true, mailSent=true`。`mailSent=false` 就是邮件没发出去：修好 SMTP 再重启一次，会再发一封。
   从现有数据库升级上来的：kunzz 里已经有管理员时这一步什么都不做。
5. 点邮件里的链接设自己的密码，设好就登录进去了；再进 `/admin` 添加员工。
6. 新人由管理员在「员工」页点「添加员工」开通（显示名称、邮箱、电话、部门），新人收到登录邮箱和临时密码，
   第一次登录先换成自己的密码，不用公司 ID 和用户名。新人不能自己申请（ADR-0024）。
   从有申请页的版本升级上来：上线前看一下还有没有没批的申请（`docker compose exec postgres psql -U chat -d chat -c "SELECT count(*) FROM users WHERE status = 'pending';"`），
   有的话上线后请管理员按邮箱添加这些人（添加时那条旧申请自动作废）。
7. 从有临时密码的旧版本升级上来：还没改临时密码的人，临时密码已经作废。让他们在登录页点「忘记密码」，或者管理员点「发设置密码链接」。
   上线前先在服务器上只读查一次 `companies` 和各公司的账号数（`docker compose exec postgres psql -U chat -d chat -c "SELECT c.code, count(u.id) FROM companies c LEFT JOIN users u ON u.company_id = c.id GROUP BY c.code;"`），
   只有 kunzz 有账号才上线；有别家公司的真实账号先停下来问清楚，他们升级后登录不了。
   同一次只读检查里再查管理员：`docker compose exec postgres psql -U chat -d chat -c "SELECT count(*) FROM users WHERE platform_admin AND company_role IS DISTINCT FROM 'superadmin';"`，
   结果必须是 0（以前的平台管理员都已经是 kunzz 的管理员）；不是 0 就先停下来，把这些人在库里处理好再上线。

## 多家公司上线前检查（V46，ADR-0025）

V46 会：停用所有不是 kunzz 的公司；把别的公司里和别人重复的邮箱改成 `legacy-<id>@legacy.invalid`（kunzz 的人不动）；
建「邮箱全局唯一」的索引；清掉所有人的超级管理员标记（启动时按 `PLATFORM_ADMIN_EMAIL` 重新指定）。上线前在服务器上**只读**查三样：

1. 重复的邮箱（被拒的老申请不算）。kunzz 之外的会被改成占位地址，以后管理员要给他们改回真邮箱；结果是空的最好：
   ```
   docker compose exec postgres psql -U chat -d chat -c "SELECT u.email, c.code, u.status FROM users u JOIN companies c ON c.id = u.company_id WHERE u.status <> 'rejected' AND u.email IN (SELECT email FROM users WHERE status <> 'rejected' GROUP BY email HAVING count(*) > 1) ORDER BY u.email, c.code;"
   ```
2. 不是 kunzz 的公司和它们的账号数（上线后都是停用的，要用的话超级管理员在「公司」页恢复）：
   ```
   docker compose exec postgres psql -U chat -d chat -c "SELECT c.code, c.name, c.disabled_at, count(u.id) FILTER (WHERE u.status IN ('active', 'disabled')) AS people FROM companies c LEFT JOIN users u ON u.company_id = c.id WHERE c.code <> 'kunzz' GROUP BY c.id ORDER BY c.created_at;"
   ```
3. `deploy/.env` 里的 `PLATFORM_ADMIN_EMAIL` 是要当超级管理员的人（kunzz 里能用的账号）。不设的话上线后没有超级管理员，「公司」页谁也进不去
   （聊天和各公司的管理后台照常用）；之后设好重启后端就行。

上线后用超级管理员登录，左边栏有「公司」，能看到 kunzz（「你所在的公司」）和停用了的老公司。

## 开一家新公司

1. 超级管理员登录，左边栏点「公司」（手机上在「更多」→「管理」→「公司」），点「开新公司」。
2. 填公司名称（不能和已有的公司重名，不分大小写）和第一位管理员的显示名称、邮箱（电话、部门可以不填）。
   邮箱不能是任何一家公司已经有账号的（一个邮箱只属于一家公司）。点「开通」。
3. 系统把登录邮箱和临时密码（72 小时）发到管理员的邮箱，邮件里写明是哪家公司。邮件没发出去：点进这家公司，在「管理员」里点「重发临时密码」。
4. 新管理员用临时密码登录，先换成自己的密码，再在「管理」里添加员工、建团队。他只看得到自己公司的人。
5. 不用了的公司在「公司」页点「停用」：这家公司的人都不能登录、所有设备马上退出，数据留着，随时可以「恢复」。
   不能停用自己所在的公司，也不能停用里面有超级管理员的公司。
6. 确定不要了：停用以后在这家公司的页面最下面点「永久删除」，打一遍公司名确认。里面所有的人、团队、聊天、文件都删掉，**不能恢复**（备份里还有）。

## 管理员建团队、加人

团队只能由管理员建、管，普通用户（包括团队负责人）不能改团队成员。公司里的聊天（私聊、小群）不用团队，员工登录后直接在「聊天」里找同事。

1. 用管理员账号登录，左边一栏点「管理团队」（或打开 `/admin?tab=teams`）。
2. 点「新建团队」，填团队名，创建。自动有一个默认频道。建好的团队一开始没有成员，管理员自己也不在里面。
3. 在这个团队那一行点「成员」，点「添加成员」，按名字或邮箱搜同事，选好后添加。新成员自动进默认频道，其他公开频道他们自己加入。
4. 指定负责人：在「成员」里把这个人的角色改成「负责人」。负责人能在团队里建频道；团队可以没有负责人。
5. 移出成员：在「成员」里点「移除」。他会退出这个团队的所有频道，之前发的消息留着，他的私聊和小群不受影响。成员不能自己退出团队，要找管理员。
6. 删团队：点「删除」，输入团队名确认。会删掉团队的频道、频道里的消息和文件，不能恢复；成员的私聊和小群不受影响。

管理员不是团队成员时能管这个团队，但看不到频道和消息、也不能在里面建频道；要看就把自己加进去（在「成员」里添加自己）。

## 清空开发数据

只在开发电脑上做。会删掉所有账号、团队、消息和上传的文件，做之前先备份。

1. 备份：`docker compose -f deploy/compose.dev.yml exec -T postgres pg_dump -U chat chat > backend/data/backups/chat-<日期>.sql`
   （`backend/data/` 已被 .gitignore，备份不会进仓库；先 `mkdir backend/data/backups`）。
2. 停掉后端（8080 端口上的进程）。
3. 清库：`docker compose -f deploy/compose.dev.yml exec postgres psql -U chat -d chat -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION chat;"`。
4. 清上传的文件和头像：删 `backend/data/files/` 和 `backend/data/avatars/` 里的内容。
5. 清 Redis：`docker compose -f deploy/compose.dev.yml exec redis redis-cli FLUSHALL`（会话、限流都在里面）。
6. 清 Mailpit：打开 http://localhost:8025 点 Delete all。
7. 重新启动后端：Flyway 重建所有表，开发用的管理员 `admin@chat.test` 回来（密码还是 `backend/data/dev-admin.properties` 里那个）。
   种子账号不会自动回来，需要时再跑 `deploy/dev/seed-accounts.mjs`。登录开发环境用 `admin@chat.test`，密码在 `backend/data/dev-admin.properties`。

## 发布

- 合并到 main → GitHub Actions 自动部署 staging。
- 在 staging 验收后打标签：`git tag v0.2.0 && git push origin v0.2.0` → 自动部署正式环境。
- 好几次推 main 挨着时，Deploy 一次只跑一个，别的排队。排队不管先后：在 Actions 里重跑一次旧的失败部署（比如 SSH 连不上），
  它会排在新的后面最后跑。所以推 main 的部署在服务器上先比一下：`/opt/chat` 现在的提交已经比这次新（这次的提交是它的祖先），
  就打一行「服务器上已经是更新的提交…，跳过」，Deploy 照样是绿的，什么都不改。（2026-12-15 就是重跑的 ebe0ff9 把 68939a3 换回去了，当时要手动修。）
  打标签的部署不比，重新部署旧标签就是回滚。
- 服务器的 SSH 偶尔连不上：Deploy 先空连一下，连不上隔 15、30、45、60 秒再试（每次最多等 20 秒），5 次都不行才失败；
  日志里有「第 N 次连不上服务器」的黄色提示。连上后部署脚本只跑一次，跑到一半断了不会自己重来。

## 部署怎么做到不停机

部署流程拉好镜像后跑 `deploy/rollout.sh`（以前是 `docker compose up -d`，后端和网页服务同时停掉重建，后端要七八秒才起来，这期间网站打不开、所有人的实时连接都断）。
脚本对后端和网页服务各做一遍：

1. 旧容器照常服务，旁边再起一个新版本的（`docker compose up -d --no-recreate --scale <服务>=2`）。
2. 等新的准备好：后端问它自己的 `/actuator/health`（从网页服务的容器里用 wget 问，后端镜像里没有 wget、curl），网页服务看它能不能回 HTTP。最多等 3 分钟。
3. 准备好了再停旧的（后端优雅关闭，先把手上的请求处理完，最多 40 秒）。网页服务停旧的之前：先等 5 秒让 Traefik 发现新容器，
   再在旧容器里建 `/tmp/draining`，它的 `/healthz` 就回 503，Traefik 的健康检查（每 2 秒，`compose.traefik.yml` 的标签）不再往它送请求，6 秒后再停。
   不这样做的话，刚停下那一两秒里 Traefik 还会把请求送到停掉的容器，用户那边卡 10 秒。
4. 新的起不来：删掉新的，旧的接着服务，脚本失败退出（Actions 里的 Deploy 变红，网站不受影响）。看脚本打出来的新容器日志找原因。

新旧同时跑的时候，Caddy 转给后端的请求连不上其中一个就换一个再试（Caddyfile 的 `lb_try_duration`），不回 502。
旧后端停下时连在它上面的实时连接会断一次，网页两秒左右自己连到新后端、补拉漏掉的消息；新旧同时跑的那几十秒里有的实时推送会晚到（推送在各自的后端里发），补拉后就齐了。

要遵守的：

- **数据库改动要和上一个版本兼容**：新后端先跑 Flyway 迁移，旧后端还要在新表结构上跑几十秒。加表、加列（带默认值或可空）没问题；
  删列、改列名、改类型要分两次上线：先上一版不再用它的代码，下一次再改表。
- 定时任务新旧同时跑不出事：日历提醒按 `FOR UPDATE SKIP LOCKED` 领，不会重复发；别的任务重复跑一次结果一样。
- 改 `compose.traefik.yml` 里网页服务的标签要小心：新旧容器标签不一样时 Traefik 认为配置冲突，整个网站回 404。
  脚本看到标签变了会在新容器好了后马上停旧的，那一次网站会有一两秒打不开。
- 单独一台机器、Caddy 自己占 80/443 时，网页服务不能两个同时跑（端口冲突），脚本会直接换掉它，网页那几秒打不开；后端照样不停机。
- 手动换版本（回滚、改了 `.env`）也可以在 `deploy/` 里跑 `bash rollout.sh`。只改了数据库、Redis、LiveKit 的配置照旧 `docker compose up -d`。
- 换完版本，`rollout.sh` 最后跑 `prune-images.sh`：chat-backend、chat-frontend 各留最新 3 个版本（`PRUNE_KEEP` 可改）和正在用的版本，更早的删掉。
  不删的话每次部署都留下一份（后端一份约 1.25 GB），一天几十次部署就是几十 GB。回滚到更早的版本：按「回滚」一节手动换（登录 ghcr 后 `docker compose pull`）；标签版本也可以重跑那次部署。

## 回滚

重新部署上一个版本：标签版本在 Actions 里重跑那个标签的 Deploy。推 main 的版本重跑旧的 Deploy 不管用（服务器上已经是更新的提交，会跳过，见「发布」），
要在 VPS 上手动换；标签版本也可以这样换：
`cd /opt/chat && git fetch -q origin <提交号或 tag 标签名> && git checkout -q --detach FETCH_HEAD`，把 `deploy/.env` 的 `APP_TAG` 改成对应的
`main-<提交号>` 或 `vX.Y.Z`，再在 `deploy/` 里 `docker compose pull && bash rollout.sh`（compose 文件和镜像要是同一个版本；不停机，见上一节）。
只能回到有 `deploy/compose.traefik.yml` 的版本（2026-12-04 这次改动之后的）：更早的版本的部署脚本写死了 `-f compose.prod.yml`，
和 Traefik 共用一台时网站会起不来。
注意：Flyway 只往前走，回滚代码前确认新版本没有不兼容的表结构改动。

## 恢复备份

`sudo deploy/backup/restore.sh [快照]`（要用 root，原因见「第一次搭服务器」的备份那步）。每月在 staging 演练一次并记录用时。

### 从本机备份恢复（方案 A）

在 `/opt/chat/deploy` 里，`D=/opt/chat/data/backups`、`DAY=<要回到的那天>`。会覆盖现在的数据，先确认日期，并先手动跑一次
`backup/local-backup.sh` 把现在的状态也留一份。

```bash
docker compose stop app
# 数据库
docker compose exec -T postgres pg_restore -U chat -d chat --clean --if-exists --no-owner < $D/chat-$DAY.dump
# 上传的文件：在后端镜像里（10001 用户）解开，属主和权限不变。只会补回和覆盖，备份之后新传的文件还在
docker compose run --rm --no-deps -T --entrypoint tar app -C /var/lib/chat/files -xzf - < $D/files-$DAY.tar.gz
docker compose start app
```

只想看看备份里有什么、不动正在用的库：起一个临时的 `postgres:18-alpine` 容器（`--network none`），把 dump 用 `pg_restore` 恢复进去查，
用完 `docker rm -f`。2026-12-05 这样演练过，用户、公司和 Flyway 版本都对得上。

## 安装包的版本号怎么定

桌面版和安卓 App 都用「大版本.功能.修复」三段，比如 1.1.10。每次出新安装包，看这次的改动加哪一段：

| 哪一段 | 什么时候加 1 | 例子 |
|---|---|---|
| 第一段（大版本） | 整个系统重新设计，或者有更大的调整 | 1.1.10 → 2.0.0 |
| 第二段（功能） | 加了新功能 | 1.1.10 → 1.2.0 |
| 第三段（修复） | 优化已有功能，或者修 bug | 1.1.10 → 1.1.11 |

- 前面一段加了，后面的归零（加新功能是 1.2.0，不是 1.2.10）。
- 一次同时有几种改动，只按最大的那种加（有新功能也有修 bug：只加第二段）。
- 桌面版和安卓各自算，只看这个安装包自己有没有变。
- 安卓的第三段要小于 100：versionCode 按「主 × 10000 + 次 × 100 + 修复」算，到 100 会和下一个功能版本撞号。
- 2026-12-09 定的规则，从下一次出安装包开始用，之前的版本号不改。

## 发布桌面版新版本

1. 改 `desktop/package.json` 的 version（按上面「安装包的版本号怎么定」）。
2. 签名：证书还没买（选好云签名服务后在这里补上配置，账号只放在打包的电脑或 CI Secrets 里）。然后在 `desktop/` 里：
   ```powershell
   npm.cmd run dist -- '-c.extraMetadata.chatAppUrl=https://你的域名' '-c.publish.url=https://你的域名/desktop/'
   # 两个参数要加单引号：不加的话 PowerShell 会把 -c.publish.url=… 拆成 -c 和 .publish.url=…，打包报 ENOENT
   ```
   没签名也能打包（约 120 MB），但安装时会出现 SmartScreen 警告，McAfee 会直接当成威胁隔离（2026-12-06 遇到过），只能内部试用。
   装的人要在 McAfee 的隔离区里恢复安装包、加进排除的文件，再运行。另一条免费的路是上架 Microsoft Store（2026-05 起公司账号免注册费，商店负责签名）。
   2026-12 比较过的签名办法：Azure Artifact Signing 不收马来西亚的公司；Certum 云签名（SimplySign）一年约 €209；
   SSL.com OV 证书 + eSigner 一年约 $309（最便宜一档每月只能签 20 次）。买了再在这里补配置。
3. 把 `desktop/release/` 里的 `Chat-Setup-<版本>.exe`、`.blockmap` 和 `latest.yml` 拷到 VPS 的 `/opt/chat/data/desktop/`
   （Caddy 在 `https://你的域名/desktop/` 提供下载，`latest.yml` 不缓存）。已安装的客户端 4 小时内发现新版本，
   后台下载，下次启动生效，托盘菜单里也能「重启并更新」。
4. 第一次安装：把安装包链接发给大家；装好后默认开机自动启动。
   网页版在 Windows 电脑上会自己出现「下载 Windows 版」（登录页左边的标语下面，「设置 → 关于」里）：
   它读 `/desktop/latest.yml` 找最新的安装包，这个文件不在就不显示。

## 安卓签名密钥

安卓 App 的每个版本都要用同一把密钥签名：手机只接受同一把密钥签的更新。**密钥丢了，所有人都得卸载重装**（聊天记录在服务器上不会丢，
但要重新登录、重新开通知），所以它和数据库备份一样重要。只需要做一次：

1. 在打包的电脑上生成（`keytool` 在 JDK 里），放在仓库外面，比如 `C:/chat-keys/`（先建好这个文件夹：`New-Item -ItemType Directory -Force C:/chat-keys`，没有的文件夹 keytool 不会自己建）：
   ```powershell
   keytool -genkeypair -keystore C:/chat-keys/chat-release.keystore -alias chat -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Chat, O=kunzz"
   ```
   它会问两次密码。密码只记在密码管理器里，不写进任何文件、不发到聊天里。
2. 备份：把 `chat-release.keystore` 拷一份到别的地方（公司网盘、U 盘），密码另外存。两样缺一样都没用。
3. 记下密钥的 SHA-256 指纹，填到两个地方：
   ```powershell
   keytool -list -v -keystore C:/chat-keys/chat-release.keystore -alias chat
   ```
   - `frontend/public/.well-known/assetlinks.json` 里 `app.chat.mobile` 那一项的 `sha256_cert_fingerprints`
     （2026-12-07 已填上正式密钥的指纹；开发版那一项还是这台电脑调试签名的指纹。指纹不对的话，正式版点聊天室的链接会在浏览器里打开，不进 App）。
   - 华为 AppGallery Connect 里正式版应用的「SHA-256 证书指纹」（见上面「华为推送」）。

## 发布安卓新版本

1. 改 `mobile/package.json` 的 version（按上面「安装包的版本号怎么定」；比如 0.2.0，versionCode 自动算成 200）。
2. 在 `mobile/` 里打包。签名密钥的路径和密码只放在这次打包的环境变量里：
   ```powershell
   $env:CHAT_KEYSTORE = 'C:/chat-keys/chat-release.keystore'
   # Windows 自带的 PowerShell 5.1 没有 -MaskInput（会把密码明文显示出来），用 -AsSecureString 再转回字符串
   $p = Read-Host '密钥密码' -AsSecureString
   $env:CHAT_KEYSTORE_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p))
   npm run dist
   ```
   打包前先确认 `mobile/android/app/google-services.json` 在（不提交，每个新的工作区都要自己放一份，见「安卓 App 的推送」）：
   缺了或者里面没有 `app.chat.mobile` 时 `npm run dist` 直接停下（0.3.0–0.6.0 就是缺了它，悄悄打成了没有谷歌推送的包）。
   生成 `mobile/release/Chat-<版本>.apk` 和 `latest.json`（约 2 MB，网页不打进安装包，每次从服务器拿）。
   这个版本有重要的修复、旧版不能再用时加 `-- --min 0.2.0`：低于 0.2.0 的 App 打开后被挡住，只能更新。不写就沿用上次的最低版本。
   打包时会用正式网站重新 `cap sync`；之后要连本机 Vite 测开发版，再用 `CHAT_APP_URL=http://10.0.2.2:5173` 同步一次（见 `mobile/README.md`）。
3. 把这两个文件拷到 VPS 的 `/opt/chat/data/android/`，**先拷安装包，再拷 `latest.json`**（不然 App 可能读到新清单、下载时安装包还没到）。
   第一次要先建这个目录，并在 `/opt/chat/deploy` 里 `docker compose up -d`，让 Caddy 挂上它。
   Caddy 在 `https://你的域名/android/` 提供下载，`latest.json` 不缓存。
4. 已经装了的 App 打开时（或在后台超过 4 小时后回来）读 `latest.json`：
   - 有新版：弹「有新版本」（更新 / 稍后；点了稍后，下次打开 App 再问）。
   - 低于最低版本：整个 App 被挡住，只有「更新」。
   - 点更新：下载到 App 自己的缓存目录，核对 sha256，对不上就删掉、提示重试；然后弹系统的「要更新这个应用吗」。
5. 第一次安装：把 `https://你的域名/android/Chat-<版本>.apk` 发给大家，或者让他们在安卓手机的浏览器里打开网站，
   登录页和「更多」里有「下载安卓 App」（读 `latest.json`，这个文件不在就不显示）。装的时候手机会问：
   - 「允许浏览器安装未知应用」：点「设置」打开开关，再返回继续装。App 第一次自己更新时也会这样问一次（允许 Chat 安装）。
   - Google Play 保护机制的「建议扫描应用」：点「扫描应用」（把安装包交给谷歌检查，稍等一会儿）或者「更多详情 → 不扫描直接安装」
     （要验证一下指纹或锁屏密码）。都可以；因为 App 不在 Play 商店里，以后每次更新都可能问。华为手机上是华为自己的安全检查，同样选继续安装。
