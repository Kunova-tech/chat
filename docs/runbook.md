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
   - 公钥（`.pub`）加到仓库 Settings → Deploy keys，**不勾** Allow write access（列表里显示 Read-only）。`ssh -T git@github.com` 回 `Hi kunzzit01/chat!` 就通了。
   - 目录里已经有 `data/`，不能直接 clone，用 init + fetch：
     `cd /opt/chat && git init -q && git remote add origin git@github.com:kunzzit01/chat.git && git fetch -q origin main && git checkout -q --detach FETCH_HEAD`。
   - 镜像在 ghcr.io 上是公开的，拉镜像不用登录；哪天改成私有，服务器要先 `docker login ghcr.io`（只给 read:packages 的令牌）。
   以后由 GitHub 的部署脚本把它切到每次部署的提交（detached HEAD），**不要在服务器上 `git pull` 或改仓库里的文件**。
   记下提交号 `git rev-parse HEAD`，并在 GitHub Actions 里确认这个提交的 Deploy 运行中 `images` 已经成功（镜像推完了才拉得到）。
   正式环境用标签：`git fetch -q origin tag vX.Y.Z && git checkout -q --detach vX.Y.Z`，下一步的 `APP_TAG` 填 `vX.Y.Z`。
5. `cp deploy/.env.example deploy/.env && chmod 600 deploy/.env`，按注释填：`DOMAIN`、`REGISTRY`、`APP_TAG`（填 `main-<完整提交号>`，
   要和第 4 步取到的提交一致）、`COMPOSE_FILE`（见下面「单独一台还是共用」）、`POSTGRES_PASSWORD`（`openssl rand -hex 32`；
   只在数据库第一次启动时生效，以后要换得进 psql 用 `ALTER USER`）、VAPID（`.env.example` 里有生成命令）、`PUSH_SUBJECT`、
   发信 SMTP 和第一个平台管理员（下面两节）。核对时只看键名和长度，别把值打到屏幕上：`awk -F= '!/^#/ && NF{print $1, length($2)}' .env`。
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
  - 已知限制：Traefik 3 默认 60 秒内要读完一个请求，网速慢时上传接近 25 MB 的文件会失败。要放宽得改 Traefik 的启动参数
    （`--entrypoints.websecure.transport.respondingTimeouts.readTimeout=300s`），会影响同一个 Traefik 后面的所有服务，先和服务器管理员商量。
  - 装好后检查：`docker compose config` 里 web 没有 `ports`、有 `traefik.` 标签；`https://<域名>/actuator/health` 通；
    聊天页开着几分钟不出现「重新连接中」（WebSocket 握手要返回 101）；故意登录失败一次，
    `docker compose exec redis redis-cli --scan --pattern 'chat:limit:*'` 里是自己的公网 IP，不是 172.x 这类内网地址。
- 退回去：`cd /opt/chat/deploy && docker compose down`。数据卷还在；加 `-v` 会删掉数据库，别加。

## 平台管理员

平台管理员管整台服务器：在 `/platform` 建公司、停用 / 恢复公司、给公司指定超级管理员、给超级管理员改邮箱和重发临时密码。

- **正式环境**：
  - `SPRING_PROFILES_ACTIVE=prod`（`deploy/compose.prod.yml` 里已经写好）：关掉开发用的平台管理员 `admin@dev`
    （prod 配置里 `chat.dev-admin.enabled` 是 false，就算误设成 true，代码在 prod 下也不建）。
  - 在 `deploy/.env` 里设 `PLATFORM_ADMIN_EMAIL=你在 kunzz 里的账号邮箱`：每次启动时找 kunzz 里这个邮箱、状态是能用的账号，
    设成平台管理员和 kunzz 的超级管理员。重复启动不出错；找不到账号只在日志里记一条警告（不写邮箱），启动照常。
  - 全新的数据库里还没有这个账号：再设 `PLATFORM_ADMIN_NAME=真名`（必填）和 `PLATFORM_ADMIN_USERNAME=用户名`（可不填，按真名建议），
    启动时自动建这个账号（kunzz 的超级管理员 + 平台管理员），临时密码发到 `PLATFORM_ADMIN_EMAIL`。kunzz 里已经有能用的超级管理员
    或平台管理员时不建。日志只写用户 id、登录名和 `mailSent`，不写邮箱和密码。他还没登录过时，临时密码过期了或者邮件没发出去，
    下次启动会换一个新的再发（所以先把 SMTP 配好；发不出去就修好 SMTP 再重启一次）。
  改完在 `deploy/` 里 `docker compose up -d` 重启后端，用这个账号登录后就能用平台后台（`/platform`）。
  以后再加平台管理员也是改这个变量（只能一个邮箱）。去掉变量不会取消已经设上的平台管理员；这一版没有取消平台管理员的界面，
  真要取消，先把 `PLATFORM_ADMIN_EMAIL` 改掉或去掉（不然下次启动又设回去），确认还有别的平台管理员，再改库：
  在 `deploy/` 里 `docker compose exec postgres psql -U chat -d chat -c "UPDATE users SET platform_admin = false WHERE id = '<账号 id>';"`。
  改错了就没人能进平台后台，只能再用 `PLATFORM_ADMIN_EMAIL` 设回来。
- **开发和 e2e**：后端启动时自动建公司 `dev`（名字 Dev）和账号 `admin@dev`（平台管理员 + dev 的超级管理员）。
  密码第一次启动时随机生成，写在 `backend/data/dev-admin.properties`（已被 .gitignore，不要提交、不要贴到聊天里），
  以后每次启动都把账号的密码设回这个文件里的值。删掉这个文件，下次启动换一个新密码。
  e2e 和种子脚本读这个文件登录；后端测试用的是 `backend/build/test-dev-admin.properties`。
- **停用公司**：这家公司所有人马上退出、不能登录，申请链接（`/join/<公司ID>`）失效；恢复后用原来的密码登录（单独停用的员工还是停用的）。
  不能停用自己账号所在的公司，也不能停用有平台管理员的公司（平台管理员之间不能互相关在外面）。
- **入职日、同一个办公室 IP**：申请、忘记密码共用「每个 IP 每小时 30 封邮件」的额度，登录失败也按 IP 计数（20 次锁 15 分钟）。
  一个办公室的人都从同一个公网 IP 出去，集中申请或登录时可能回 429「尝试次数太多」。确认不是有人在乱试以后，清掉限流计数：
  在 `deploy/` 里 `docker compose exec redis sh -c "redis-cli --scan --pattern 'chat:limit:*' | xargs -r redis-cli DEL"`。

## 配置发信 SMTP

批准申请、重发临时密码、忘记密码都要发邮件。开发时发到 Mailpit（不用配）；正式环境用自己的邮箱账号。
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
邮件发不出去时，管理后台的操作照样生效，界面会提示「邮件没发出去」，修好配置后点「重发临时密码」。

## 第一家公司和第一个 IT 管理员（新服务器）

1. 第一次启动后端时 Flyway 会建好公司 `kunzz`（V8 脚本），不用手动建。
2. `SPRING_PROFILES_ACTIVE=prod` 已经在 `deploy/compose.prod.yml` 里写好（关掉开发用的 `admin@dev`），不用设。
   先配好 SMTP（上一节）：第一个 IT 管理员的临时密码靠邮件送到。
3. 在 `deploy/.env` 里设 IT 管理员的邮箱和真名（用户名可以不填，按真名建议，比如 HONG MING SOON → hms）：
   ```
   PLATFORM_ADMIN_EMAIL=it管理员的邮箱
   PLATFORM_ADMIN_NAME="HONG MING SOON"
   PLATFORM_ADMIN_USERNAME=
   ```
   `DOMAIN` 也要填对：邮件和邀请链接里的网址是 `https://<DOMAIN>`（compose 里的 `PUBLIC_URL`）。
4. 启动（或重启）后端。全新的数据库：自动建好这个账号（kunzz 的超级管理员 + 平台管理员），登录信息（`用户名@kunzz` 和临时密码）
   发到那个邮箱，日志里有一行 `Platform admin created from PLATFORM_ADMIN_EMAIL: user … (hms@kunzz), mailSent=true`。
   `mailSent=false` 就是邮件没发出去：修好 SMTP 再重启一次，会换一个新的临时密码再发。
   从现有数据库升级上来的：老账号本来就在 kunzz 里，这一步只把这个邮箱的账号设成平台管理员和超级管理员，不新建。
5. 用邮件里的用户名和临时密码登录，先设自己的密码，再进 `/admin` 审核员工申请，或进 `/platform` 建新公司并指定它的第一个超级管理员
   （临时密码会发到那个人的邮箱）。以后别的公司和超级管理员都在 `/platform`、`/admin` 里建，不用改库。
6. HR 只要把公司 ID（比如 `kunzz`）告诉新人：新人在登录页点「申请账号」，填公司 ID，确认公司名字，再填真名和邮箱申请；
   直接打开 `https://<域名>/join/<公司ID>` 也行。批准后新人收到用户名和临时密码，第一次登录改密码。

## 清空开发数据

只在开发电脑上做。会删掉所有账号、团队、消息和上传的文件，做之前先备份。

1. 备份：`docker compose -f deploy/compose.dev.yml exec -T postgres pg_dump -U chat chat > backend/data/backups/chat-<日期>.sql`
   （`backend/data/` 已被 .gitignore，备份不会进仓库；先 `mkdir backend/data/backups`）。
2. 停掉后端（8080 端口上的进程）。
3. 清库：`docker compose -f deploy/compose.dev.yml exec postgres psql -U chat -d chat -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION chat;"`。
4. 清上传的文件和头像：删 `backend/data/files/` 和 `backend/data/avatars/` 里的内容。
5. 清 Redis：`docker compose -f deploy/compose.dev.yml exec redis redis-cli FLUSHALL`（会话、限流都在里面）。
6. 清 Mailpit：打开 http://localhost:8025 点 Delete all。
7. 重新启动后端：Flyway 重建所有表，开发用的 `admin@dev` 和公司 `dev` 回来（密码还是 `backend/data/dev-admin.properties` 里那个）。
   种子账号不会自动回来，需要时再跑 `deploy/dev/seed-accounts.mjs`。登录开发环境用 `admin@dev`，密码在 `backend/data/dev-admin.properties`。

## 发布

- 合并到 main → GitHub Actions 自动部署 staging。
- 在 staging 验收后打标签：`git tag v0.2.0 && git push origin v0.2.0` → 自动部署正式环境。

## 回滚

重新部署上一个版本：在 Actions 里重跑那个版本的 Deploy；或在 VPS 上
`cd /opt/chat && git fetch -q origin <提交号或 tag 标签名> && git checkout -q --detach FETCH_HEAD`，把 `deploy/.env` 的 `APP_TAG` 改成对应的
`main-<提交号>` 或 `vX.Y.Z`，再在 `deploy/` 里 `docker compose up -d`（compose 文件和镜像要是同一个版本）。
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

## 发布桌面版新版本

1. 改 `desktop/package.json` 的 version。
2. 签名：证书还没买（选好云签名服务后在这里补上配置，账号只放在打包的电脑或 CI Secrets 里）。然后在 `desktop/` 里：
   ```powershell
   npm run dist -- -c.extraMetadata.chatAppUrl=https://你的域名 -c.publish.url=https://你的域名/desktop/
   ```
   没签名也能打包（约 120 MB），但安装时会出现 SmartScreen 警告，只能内部试用。
3. 把 `desktop/release/` 里的 `Chat-Setup-<版本>.exe`、`.blockmap` 和 `latest.yml` 拷到 VPS 的 `/opt/chat/data/desktop/`
   （Caddy 在 `https://你的域名/desktop/` 提供下载，`latest.yml` 不缓存）。已安装的客户端 4 小时内发现新版本，
   后台下载，下次启动生效，托盘菜单里也能「重启并更新」。
4. 第一次安装：把安装包链接发给大家；装好后默认开机自动启动。
   网页版在 Windows 电脑上会自己出现「下载 Windows 版」（登录、申请加入页左边的标语下面，个人资料的「通知」里）：
   它读 `/desktop/latest.yml` 找最新的安装包，这个文件不在就不显示。
