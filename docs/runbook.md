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
   - 每晚在这台机器上导出数据库、备份上传的文件，各留 7 天，防误删和误操作。**部署用户的** crontab（`crontab -e`，不用 root）加上
     `15 2 * * * /opt/chat/deploy/backup/local-backup.sh >> /opt/chat/data/backups/local-backup.log 2>&1`，
     手动跑一次 `deploy/backup/local-backup.sh`，看 `/opt/chat/data/backups/` 里有 `batch-<日期>_<时分秒>/`，里面是 `db.dump` 和 `files/`。
     没变过的文件，几份备份之间是硬链接，硬盘上只存一份：7 份备份约占「一套文件 + 这几天新增的」，不是 7 套。
     所以不要手动改 `files/` 里的内容（每份都会跟着变），删整份 `batch-…` 没关系。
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

「文件」页和聊天里（ADR-0038；聊天里的 xlsx 不用它，后端自己读）看 Word、Excel、PPT 时，后端把文件交给 `docs` 容器（`gotenberg/gotenberg:8`，里面是 LibreOffice）转成 PDF（ADR-0028）。

- 正式环境：`deploy/compose.prod.yml` 里的 `docs` 服务，只在内部网络，后端经 `CHAT_PREVIEW_URL`（默认 `http://docs:3000`）连它。
  内存上限 1.5 GB，转 50 次重启一次 LibreOffice。部署脚本照常把它起起来，不用另外操作。服务器上已有别的服务的 Gotenberg 容器，不要动它。
- 开发：`docker compose -f deploy/compose.dev.yml up -d docs`（本机 3100 端口）。没起时 Office 文件的预览显示「预览服务暂时不能用」，别的不受影响。
- 转好的 PDF 存在文件目录里，跟着文件一起备份；原文件删了它也删。
- 看它在不在：服务器上 `docker compose ps docs`；日志 `docker compose logs --tail 50 docs`（日志里没有文件内容，只有请求）。

## 在线编辑（Euro-Office）

聊天里的 docx、xlsx、pptx、pdf 点「编辑」就能改（ADR-0039）。编辑器是单独的容器 `office`（`deploy/compose.office.yml`），
在自己的域名 `office.<域名>` 上，经 Traefik → `web`（Caddy）→ `office`。**没开时**：没有「编辑」，看、下载照常。

### 开通步骤

1. **DNS**：加一条 A 记录 `office.<域名>`，指向服务器的公网 IP（和聊天的域名同一个）。要先生效，Traefik 才申请得到证书。
2. **`.env`**：在服务器的 `deploy/` 里（没有这两行先照 `.env.example` 加上空的；值不要显示出来）：
   ```bash
   sed -i "s|^OFFICE_JWT_SECRET=.*|OFFICE_JWT_SECRET=$(openssl rand -hex 32)|; s|^OFFICE_URL=.*|OFFICE_URL=https://office.$(grep '^DOMAIN=' .env | cut -d= -f2)|" .env
   ```
   再在 `COMPOSE_FILE` 最后加上 `:compose.office.yml`。
3. **启动**：`docker compose pull office && docker compose up -d`（不写 `-f`）。镜像约 1 GB，第一次启动要一两分钟。
4. **试一下**：`curl https://office.<域名>/healthcheck` 返回 `true`。然后在聊天里发一个 Excel，点「编辑」改一格，点「完成」，约 10 秒后卡片上写「第 2 版」。「文件」页里的 Excel 点开就直接是编辑器。

### 平时要知道的

- **内存**：平时 1 到 3 GB，上限 5 GB。
- **存在哪**：每一版都和别的附件一样存在文件卷里，跟着一起备份。`officedata`、`officedb` 只有正在改、还没存回来的内容，不用备份，但有人在编辑时别删。
- **重启**：`office` 停之前有 60 秒把改动存回来。尽量挑没人编辑的时候。
- **日志**：`docker compose logs --tail 50 office`；存不成时看 `app` 的日志（只有附件 id，没有文件名和内容）。
- **「编辑器打不开」**：先看 healthcheck，再看证书（浏览器直接打开上面那个地址）。
- **关掉**：`.env` 里 `OFFICE_URL` 清空，`docker compose up -d`。改好的版本都还在。
- **换密钥**：改 `OFFICE_JWT_SECRET` 后 `up -d`，正在编辑的人要重新打开。
- **升级**：镜像按 sha256 固定。换新的要同时改 `compose.office.yml` 和 `compose.dev.yml`，再跑一遍 `E2E_OFFICE=1` 的 `edit-files`，并在手机大小里把 Word、Excel、PPT 各打开看一眼（`deploy/office/phone.js` 靠编辑器页面里的 class）。
- **换成 ONLYOFFICE 企业版**：换镜像、放许可证，把挂载路径里的 `euro-office` 改成 `onlyoffice`；密钥和网址不变。

开发：`docker compose -f deploy/compose.dev.yml up -d office`（本机 8096 端口）。没起时点「编辑」会说编辑器打不开。

## 部门跟着 AIOS

chat 的后端每分钟去 AIOS 拿一次部门名单（ADR-0042），每家公司只拿自己连着的那个集团或公司的。只有商户、公司和部门的名字，没有员工；但这把密钥读得到**所有商户**的，别给别人。两台服务器各填一把**同样的**密钥，不用开端口、不用连对方的数据库。

### 开通步骤

1. **生成密钥**：在 chat 服务器的 `deploy/` 里（没有这两行先照 `.env.example` 加上空的；网址换成 AIOS 的）：
   ```bash
   sed -i "s|^AIOS_KEY=.*|AIOS_KEY=$(openssl rand -hex 32)|; s|^AIOS_URL=.*|AIOS_URL=https://aiosnova.com|" .env
   ```
2. **把同一把密钥交给管 AIOS 服务器的人**：填进 AIOS 后端 `.env` 的 `DEPARTMENT_FEED_KEY`。
   当面给或者用能阅后即焚的方式，不要发在群里、不要写进 GitHub。最好先填密钥、再合并 AIOS 的改动：合并后它自动发布，会一起读到。发布以后才填的，要重新创建后端容器（`up -d --force-recreate backend`），只 `docker restart` 读不到。
3. **让 chat 读到**：`bash rollout.sh`（不停机换上，见「部署怎么做到不停机」）。
4. **试一下**：在 `deploy/` 里跑（只显示状态码，不显示密钥）：
   ```bash
   (. <(grep -E '^AIOS_(URL|KEY)=' .env); curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $AIOS_KEY" "$AIOS_URL/api/identity/department-feed/merchants")
   ```
   `200` 是通了；`401` 是两边密钥不一样；`404` 是 AIOS 还没发布这个接口，或者还没填密钥（不到 32 个字符也算没填）。
5. **开通公司**：超级管理员在「管理 → 所有公司」，AIOS 的集团和公司已经列在那里，按「开通 chat」、填一位管理员。部门自己进来。
   以前开的公司点进去按「连上 AIOS」。同名的部门自动对上，对错了由那家公司的管理员在「部门 → 对照表」里改。

### 升级到多个商户（V91）

AIOS 先发布有 `/department-feed/merchants` 的版本，再发布 chat。反过来的话，部门会写「AIOS 那边还没准备好」、停在上一次的样子，AIOS 发布以后自己接上。
已经连着的公司不用重新连。

### 平时要知道的

- **连不上**：「部门」页那一条会变黄、写明原因，部门保持上一次的样子，恢复以后自己接上。日志里是 `aios.unavailable`，只在刚出问题时记一行。
- **改了什么**：日志 `aios.departments` 记加了、改名、删了几个。
- **商户在 AIOS 停用了**：chat 不会跟着停，「所有公司」旁边有一个点，由超级管理员选「先留着」还是「停用这家公司」。
- **不想跟了**：在「所有公司」里点那家公司的「断开」，部门和人都留着。只清空 `.env` 不会停，部门还锁着，页面会写「还没填 AIOS 的地址和密钥」。
- **换密钥**：两边一起换，中间那几分钟只是不更新。

开发：`AIOS_URL` 可以写 `http://localhost:<端口>`（只有本机能用 http）。

## 工作（AIOS 派的）

「工作」那一格（ADR-0044）。先开通「部门跟着 AIOS」，再填另外一把密钥：这把能替员工交结果，不要和 `AIOS_KEY` 用同一把。

1. **AIOS 那边先发布**有 `/api/identity/work-chat/` 的版本，数据库已经执行过 `V48`。
2. **生成密钥**：在 chat 服务器的 `deploy/` 里（没有这一行先照 `.env.example` 加上空的）：
   ```bash
   sed -i "s|^AIOS_WORK_KEY=.*|AIOS_WORK_KEY=$(openssl rand -hex 32)|" .env
   ```
3. **同一把填进 AIOS 后端 `.env` 的 `CHAT_WORK_KEY`**，重新创建它的后端容器。交密钥的办法和上面一样。
4. **让 chat 读到**：`bash rollout.sh`，再试一下（只显示状态码，`200` 是通了，`401` 是密钥不一样，`404` 是 AIOS 还没发布或没填）：
   ```bash
   (. <(grep -E '^AIOS_(URL|WORK_KEY)=' .env); curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $AIOS_WORK_KEY" "$AIOS_URL/api/identity/work-chat/people")
   ```

- **有人看不到「工作」**：两边的邮箱要一样，两边都要是在用的账号。改好以后最多等 5 分钟。
- **连不上**：日志 `work.aios_unavailable`，只在刚出问题时记一行，恢复了记 `work.aios_back`；中间的变化恢复以后补通知。
- **关掉**：清空 `AIOS_WORK_KEY` 再 `bash rollout.sh`，那一格就没了，AIOS 的资料不受影响。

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
长边 1920（1080p，2026-12-17 前是 1280、2.5 Mbps）、H.264 约 5 Mbps、最多 30 帧、AAC 128k，`+faststart`。聊天里播放走 `/api/files/{id}/play`，网盘预览走 `/api/drive/items/{id}/play`，下载还是原片。

- 排队记在 `attachments.play_state`（V57）和 `drive_items.play_state`（V58，先转聊天的，再转网盘的）：`pending` 等着转，`done` 转好了（`play_key`、`play_size`），`skipped` 不用转，`failed` 转不出来；
  后两种和还在排队的都播原片。重启、部署后过一分钟接着转没转完的。
- 不转的：1080p 以内、码率不高的 H.264；4K 但已经压得很小、转了省不到两成的。其中目录（moov）在文件最后的，不重新编码，只搬一份目录在最前面的当播放版（也算 `done`），iPhone 点开才快。别的编码（iPhone 的 HEVC、webm）就算小也转，为了各个浏览器都能放。
- 一次只转一个，ffmpeg 用 `CHAT_VIDEO_TRANSCODE_THREADS` 个线程（默认 4，2026-12-28 前是 2），刚发的先转，用 `nice -n 10` 跑，服务器上别的服务优先。
  一分钟 1080p 大约要一两分钟；最多等视频长度的 5 倍（至少 10 分钟），超时算 `failed`。
- 空间：每个转过的视频多存一份，大约一分钟 38 MB，不算进网盘空间。删消息、删会话、删网盘文件、删公司时播放版跟着删。
- 网盘只给现在这一版转：传新版本、恢复旧版本时旧的播放版删掉、重新转；看旧版本放的是原片。聊天里的视频存进网盘时转好的播放版跟着复制；网盘的视频发到聊天会再转一次。
- 日志：`video.play_done id= size= play_size= ms=`、`video.play_failed id= reason=`（不记文件名）。
  看排队：`SELECT play_state, count(*) FROM attachments WHERE play_state IS NOT NULL GROUP BY 1;`（网盘把 `attachments` 换成 `drive_items`）
- 老视频由 V80 排进队补做（2026-12-28），部署后在后台一个个转。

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

1. 超级管理员登录，左边栏点「管理」，再点「所有公司」（手机上点右上角自己的头像 →「管理后台」），点「开新公司」。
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
- 服务器的 SSH 偶尔连不上：某一台 GitHub 机器连着十几分钟都连不上，同一时间别的网络都正常，换一台新机器马上就好
  （2026-12-21 查过：服务器的 ufw、fail2ban 都没拦，连接根本没到服务器）。所以部署分三个 job（deploy、deploy-2、deploy-3，
  步骤都在 `.github/actions/ssh-deploy`）：每台机器先空连，连不上隔 20 秒再试，3 分钟还不行就交给下一台新机器，三台都不行才失败。
  日志里有「第 N 次连不上服务器」「换一台机器再试」的黄色提示，这时 deploy 是绿的、deploy-2 接着跑。
  连上后部署脚本只跑一次，跑到一半断了不会自己重来，也不交给下一台。

## 部署怎么做到不停机

部署流程拉好镜像后跑 `deploy/rollout.sh`（以前是 `docker compose up -d`，后端和网页服务同时停掉重建，后端要七八秒才起来，这期间网站打不开、所有人的实时连接都断）。
脚本对后端和网页服务各做一遍：

1. 旧容器照常服务，旁边再起一个新版本的（`docker compose up -d --no-recreate --scale <服务>=2`）。
2. 等新的准备好：后端问它自己的 `/actuator/health`（从网页服务的容器里用 wget 问，后端镜像里没有 wget、curl），网页服务看它的 `/healthz` 和首页是不是都回 200。最多等 3 分钟。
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

`sudo deploy/backup/restore.sh [批次]`（要用 root，原因见「第一次搭服务器」的备份那步）。每月在 staging 演练一次并记录用时。
不写批次就恢复最近一批完整的：`backup.sh` 给同一次备份的数据库和文件打同一个 `batch-<时间>` 标签，两份都传好了才标 `complete`。

两个恢复脚本（restic 的 `restore.sh`、方案 A 的 `local-restore.sh`）做法一样：先把数据库恢复到旁边的 `<库名>_restoring`，
再补回文件，都成功了才停一下后端、两个库换名字、启动后端。前面哪一步失败，网站都没停、还在用原来的数据库。
原来的库留着，叫 `<库名>_before_<时间>`，确认没问题再按脚本最后打印的命令删掉（占一份数据库的空间）。
想退回去：停后端，把现在的库改个名字，再把 `_before_` 那个改回原来的名字，启动后端。

### 从本机备份恢复（方案 A）

在 `/opt/chat/deploy` 里用部署用户跑，写要回到的那天（不写就是最近一次；一天有几次时写完整的 `2026-12-21_021500` 选其中一次）：

```bash
backup/local-restore.sh 2026-12-21
```

备份那天以后的消息会不见（原来的库还留着，能查），文件只补回和覆盖，备份之后新传的还在。
每次备份一个文件夹 `batch-<日期>_<时分秒>/`，两份都做好、检查过才会有这个名字；`.tmp` 结尾的是没做完的。2026-12-28 以前的里面是 `files.tar.gz`，照样能恢复；更早的
`chat-<日期>.dump` 加 `files-<日期>.tar.gz` 也认。只有 `chat-….db-only.dump` 的那次是文件没备份成（看 `local-backup.log`），脚本不会用它；真要用只能自己手动恢复数据库。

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

## 网页每轮更新的版本号和更新内容

网页和服务器每次上线算一轮，再小也有自己的版本号，和安装包用同一套三段规矩（上面那张表），从 1.0.0 开始。安装包的号另外算。

1. 先上线，确认网站是新的。
2. 超级管理员在「管理 → 更新内容」写这一轮改了什么：点「新增更新」，写标题和正文，选这一版是新功能、小修复还是大改版，版本号自动加（第二段 / 第三段 / 第一段）。
3. 点「发布」：所有公司的人铃铛里多一条，手机和电脑弹一条通知（免打扰的不弹）。发布后能改字，版本号不变，不再提醒；也能删，删了大家的铃铛里就没有了，弹过的通知收不回来。删的是最新一版时，它的号下一版会再用。

不发布，「设置 → 关于」里的版本号就还是上一轮的。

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

## 发布 Mac 版

没有 Mac、也没有苹果开发者账号（ADR-0033）：在 GitHub 的 Mac 机器上打包，App 只做 ad-hoc 签名、不公证，不能自动更新（只提示去下载）。

1. 改 `desktop/package.json` 的 version（按上面「安装包的版本号怎么定」；Windows 版、Mac 版共用这一个版本号，两边一起发）。
   提交并推到 GitHub（工作流用推上去的代码打包）。
2. 打包：GitHub 仓库 → Actions → 「Desktop (Mac)」→ Run workflow，选分支（一般是 `main`），网页版地址用默认的正式网站（只接受 https）。
   约 10 分钟。也可以用命令（要先 `gh auth login`）：
   ```powershell
   gh workflow run desktop-mac.yml --ref main
   gh run watch
   ```
   跑完在这次运行的页面最下面下载 artifact `chat-mac`（zip，保留 30 天），解开是 `Chat-<版本>-mac.dmg`（约 200 MB）和 `latest-mac.json`。
   命令行下载：`gh run download <运行编号> -n chat-mac -D mac-release`。
3. 拷到服务器的 `/opt/chat/data/desktop/mac/`，**先拷 dmg，再拷 `latest-mac.json`**（不然装好的 Mac 版可能读到新清单、dmg 还没到）。
   第一次要先建这个文件夹（`/opt/chat/data/desktop/` 已经挂进 Caddy，子文件夹不用改 compose、不用重启）：
   ```powershell
   ssh chat-vps "mkdir -p /opt/chat/data/desktop/mac"
   scp mac-release/Chat-<版本>-mac.dmg chat-vps:/opt/chat/data/desktop/mac/
   scp mac-release/latest-mac.json chat-vps:/opt/chat/data/desktop/mac/
   ```
   deploy 用户写不进这个文件夹时，在服务器上 `sudo chown deploy /opt/chat/data/desktop/mac`（sudo 的密码自己输）。
   Caddy 在 `https://你的域名/desktop/mac/` 提供下载，`latest-mac.json` 不缓存。旧的 dmg 留一两个版本再删。
   上线前 Caddyfile 要是这次改过的（`*.json` 不缓存、`.dmg` 的类型），也就是这个提交已经部署过。
4. 网页版在 Mac 电脑的浏览器里会自己出现「下载 Mac 版」（登录页卡片下面，「设置 → 关于」里），下面一段小字说第一次怎么打开；
   它读 `/desktop/mac/latest-mac.json`，这个文件不在就不显示。iPad 不显示。
5. 装好的 Mac 版每 4 小时读一次 `latest-mac.json`：有新版弹一次通知，菜单栏图标的菜单里多一项「下载新版本」，
   点了在浏览器里下载 dmg。用户打开 dmg、把 Chat 拖进「应用程序」选「替换」，再打开（第一次又会被拦一下，同下）。
6. 第一次安装（告诉 Mac 用户）：打开 dmg，把 Chat 拖进「应用程序」，在「应用程序」里双击 Chat：会说「Apple 无法验证…」，点「完成」；
   再到「系统设置 → 隐私与安全性」，往下拉点 Chat 旁边的「**仍要打开**」，输开机密码，再点「打开」（双击后一小时内做，过了那一行会消失，要重新双击）。
   macOS 15 起右键「打开」已经不管用（2026-12-16 用户就卡在这里）。会用终端的也可以 `xattr -dr com.apple.quarantine /Applications/Chat.app` 再打开。
   之后就和别的 App 一样。第一次通话时系统会问麦克风、摄像头，选「允许」；共享屏幕要在「隐私与安全性 → 屏幕与系统录音」里打开 Chat。
   截图（⌥A，ADR-0034）第一次按会请用户在「隐私与安全性 → 屏幕录制」里打开 Chat（系统会让 Chat 重新打开）；
   想像 Windows 那样只框浏览器里的网页，再在「辅助功能」里打开 Chat（Chat 的「设置 → 通知」里有这两项和「打开」按钮）。
   **每装一个新版本，这两个权限多半要重新给**：没签名的 App 系统按版本认，在列表里选中旧的 Chat 点「−」删掉，再点「+」加「应用程序」里的 Chat。
7. 每次打新版先在一台 Mac 上过一遍：能打开、能登录、收得到通知、Dock 上有未读数、菜单栏图标在、⌘C ⌘V 能用、关掉窗口点 Dock 图标能回来、
   ⌘Q 能退出、通话有声音和画面。Intel 的 Mac 有的话也试一下。截图另外查（只能在真 Mac 上查，GitHub 上只查得到小程序编得过、认得出字）：
   - 麦克风（不算截图，也只能在真 Mac 上查）：先运行 `tccutil reset Microphone app.chat.desktop`，打电话时系统弹框点「不允许」，通话里马上出现去哪里打开的提示；
     到系统设置里打开、退出 Chat 再打开后，对方听得到。摄像头（`tccutil reset Camera app.chat.desktop`）同样过一遍。
   - 第一次按 ⌥A：出现权限提示；打开权限、Chat 重新打开后能截。
   - 按键到出画面快、不闪、没有过渡，和微信并排比一次（`CHAT_DESKTOP_DEBUG=1` 从终端打开 `/Applications/Chat.app/Contents/MacOS/Chat` 能看到 `snip time` 每一步的毫秒数）。
   - 鼠标停在窗口上框住整个窗口；开了「辅助功能」后停在 Safari、Chrome 上只框网页。
   - Retina 屏和普通屏、两块屏时截出来不糊、位置不偏；别的程序全屏时也能盖上去，菜单栏和程序坞也盖住；截完键盘回到原来的程序。
   - 标注、复制（⌘C）、发到聊天、保存（⌘S）、钉在桌面、提取文字（中文）、长截图（自己滚）；聊天输入框旁的剪刀截出来没有 Chat 自己的窗口。
   - 装一个新版本后截图还灵不灵，不灵时提示对不对。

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
   登录页和「更多」（点自己的头像）里有「下载安卓 App」（读 `latest.json`，这个文件不在就不显示）。装的时候手机会问：
   - 「允许浏览器安装未知应用」：点「设置」打开开关，再返回继续装。App 第一次自己更新时也会这样问一次（允许 Chat 安装）。
   - Google Play 保护机制的「建议扫描应用」：点「扫描应用」（把安装包交给谷歌检查，稍等一会儿）或者「更多详情 → 不扫描直接安装」
     （要验证一下指纹或锁屏密码）。都可以；因为 App 不在 Play 商店里，以后每次更新都可能问。华为手机上是华为自己的安全检查，同样选继续安装。
