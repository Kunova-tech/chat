# 运维手册

## 第一次搭服务器

1. VPS 加固：建普通用户并加入 docker 组；`/etc/ssh/sshd_config` 里关掉密码登录和 root 登录；
   `ufw allow 22,80,443/tcp && ufw allow 443/udp && ufw enable`；装 `unattended-upgrades` 和 `fail2ban`。
2. 装 Docker 和 restic。
3. `git clone` 仓库到 `/opt/chat`，`cp deploy/.env.example deploy/.env`，填好后 `chmod 600 deploy/.env`。
   建上传文件目录并交给容器里的用户：`mkdir -p /opt/chat/data/files && sudo chown 10001:10001 /opt/chat/data/files`。
4. 域名 A 记录指向 VPS。
5. `cd /opt/chat/deploy && docker compose -f compose.prod.yml --env-file .env up -d`。Caddy 会自动申请证书。
6. `restic init` 初始化备份仓库（另一台服务器或 S3 兼容存储，不能是这台 VPS 本身），crontab 加上 `deploy/backup/backup.sh`。
7. 留意硬盘：上传的文件存在这台 VPS 上，用到 70% 时考虑扩容或把文件存储切到对象存储（ADR-0008）。
8. UptimeRobot 监控 `https://<域名>/actuator/health`。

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
  改完 `docker compose -f compose.prod.yml --env-file .env up -d` 重启后端，用这个账号登录后就能用平台后台（`/platform`）。
  以后再加平台管理员也是改这个变量（只能一个邮箱）。去掉变量不会取消已经设上的平台管理员；这一版没有取消平台管理员的界面，
  真要取消，先把 `PLATFORM_ADMIN_EMAIL` 改掉或去掉（不然下次启动又设回去），确认还有别的平台管理员，再改库：
  `docker compose -f compose.prod.yml exec postgres psql -U chat -d chat -c "UPDATE users SET platform_admin = false WHERE id = '<账号 id>';"`。
  改错了就没人能进平台后台，只能再用 `PLATFORM_ADMIN_EMAIL` 设回来。
- **开发和 e2e**：后端启动时自动建公司 `dev`（名字 Dev）和账号 `admin@dev`（平台管理员 + dev 的超级管理员）。
  密码第一次启动时随机生成，写在 `backend/data/dev-admin.properties`（已被 .gitignore，不要提交、不要贴到聊天里），
  以后每次启动都把账号的密码设回这个文件里的值。删掉这个文件，下次启动换一个新密码。
  e2e 和种子脚本读这个文件登录；后端测试用的是 `backend/build/test-dev-admin.properties`。
- **停用公司**：这家公司所有人马上退出、不能登录，申请链接（`/join/<公司ID>`）失效；恢复后用原来的密码登录（单独停用的员工还是停用的）。
  不能停用自己账号所在的公司，也不能停用有平台管理员的公司（平台管理员之间不能互相关在外面）。
- **入职日、同一个办公室 IP**：申请、忘记密码共用「每个 IP 每小时 30 封邮件」的额度，登录失败也按 IP 计数（20 次锁 15 分钟）。
  一个办公室的人都从同一个公网 IP 出去，集中申请或登录时可能回 429「尝试次数太多」。确认不是有人在乱试以后，清掉限流计数：
  `docker compose -f compose.prod.yml exec redis sh -c "redis-cli --scan --pattern 'chat:limit:*' | xargs -r redis-cli DEL"`。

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

改完重启后端：`docker compose -f compose.prod.yml --env-file .env up -d`。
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
4. 清上传的文件：删 `backend/data/files/` 里的内容。
5. 清 Redis：`docker compose -f deploy/compose.dev.yml exec redis redis-cli FLUSHALL`（会话、限流都在里面）。
6. 清 Mailpit：打开 http://localhost:8025 点 Delete all。
7. 重新启动后端：Flyway 重建所有表，开发用的 `admin@dev` 和公司 `dev` 回来（密码还是 `backend/data/dev-admin.properties` 里那个）。
   种子账号不会自动回来，需要时再跑 `deploy/dev/seed-accounts.mjs`。登录开发环境用 `admin@dev`，密码在 `backend/data/dev-admin.properties`。

## 发布

- 合并到 main → GitHub Actions 自动部署 staging。
- 在 staging 验收后打标签：`git tag v0.2.0 && git push origin v0.2.0` → 自动部署正式环境。

## 回滚

重新部署上一个标签：在 Actions 里重跑那个标签的 Deploy，或在 VPS 上把 `.env` 的 `APP_TAG` 改回去再 `docker compose ... up -d`。
注意：Flyway 只往前走，回滚代码前确认新版本没有不兼容的表结构改动。

## 恢复备份

`deploy/backup/restore.sh [快照]`。每月在 staging 演练一次并记录用时。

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
   网页版在 Windows 电脑上会自己出现「下载 Windows 桌面版」（登录、申请加入页左边的标语下面，个人资料的「通知」里）：
   它读 `/desktop/latest.yml` 找最新的安装包，这个文件不在就不显示。
