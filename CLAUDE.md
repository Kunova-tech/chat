# 给 Claude 的项目说明

Teams 风格的团队聊天室。怎么跑、目录是什么见 [README.md](README.md)，设计决定见 [docs/](docs/)。
这里只记开工前要知道、从代码里不容易看出来的东西。

## 开工前先看

- [CHANGELOG.md](CHANGELOG.md) 的「未发布」：上次提交之后改了什么还没提交。
- `git log` 和 `git status`：每个 Sprint 一个提交，提交信息分 Backend / Frontend / Docs 写了改动清单。
- 动到哪块就读哪份：接口 `docs/api/openapi.yaml`，推送事件 `docs/events.md`，同步规则 ADR-0015，
  权限 ADR-0010 和 ADR-0019（聊天不属于团队，团队由管理员管，404 / 403 的划分），数据访问 ADR-0014（JdbcClient，不用 JPA），浏览器推送 ADR-0016。

## 代码在哪

- 后端模块（Spring Modulith，边界由 `ModularityTests` 检查）：`backend/src/main/java/app/chat/<模块>/`，
  模块对外的东西放模块根包，其他放 `internal/`。模块之间用事件（`TeamEvents`、`UserEvents`），不直接调对方 internal。
  - identity：账号、申请、管理后台、登录、设密码链接、邮件；team：团队、成员（团队只能管理员建、管，没有邀请，ADR-0019）；conversation：会话、消息、表情、@；realtime：推送、在线。
  - file：上传下载、缩略图（实现 conversation 的 `MessageAttachments`）；search：只读 SQL 搜索；
    notification：浏览器推送和免打扰（听 `MessageEvents.MessagePosted`，ADR-0016）。
- 数据库只能加新的 Flyway 脚本：`backend/src/main/resources/db/migration/V<n>__*.sql`，不改旧脚本。
- 前端：`frontend/src/` 按功能分（auth、teams、chat、profile、search、notifications、desktop、admin），接口在 `api/`，文字在 `i18n/zh.ts` 和 `en.ts`（两份都要加），
  聊天在 `/chat`、`/chat/c/:id`（私聊和小群，不属于团队，`team_id` 为空），频道在 `/t/:teamId/c/:id`，全局搜索 `/search`，管理后台的「团队」页 `admin/TeamsTab.tsx`。
  手机外框在 `app/mobile/`（宽度 ≤ 760px 且不是桌面版时 `AppShell` 换成它：顶部栏、底部「聊天 / 团队 / 更多」、头像菜单），
  `/teams`、`/more` 只在手机外框里有（电脑上跳回 `/chat`）；样式在 `styles/mobile.css`。测试里模拟手机宽度用 `test/media.ts` 的 `stubViewport`。
  PWA 的 PNG 图标由 `frontend/scripts/make-icons.mjs` 从 `favicon.svg` 生成。
  样式在 `styles/`（`app.css` 外框和团队页，`chat.css` 聊天，`controls.css` 通用控件）。
- 桌面版外壳：`desktop/src/main.ts`（托盘、通知、角标、自动更新），网页能调的接口在 `preload.ts`。
- 消息同步：`chat/messageStore.ts`（按 id 合并、updatedSeq 大的赢）和 `chat/sync.ts`（拉取、补拉、发送队列）。

## 写代码的规矩

- 前端风格：不写分号、单引号、一行 120–130 字左右。不要跑 prettier（不是项目工具，会改乱格式）。
- 注释和界面文字用中文，大白话；英文文案同步写。
- 不把消息内容写进日志（ADR-0011）。不是成员一律 404，是成员但权限不够 403（ADR-0010）。
- 改接口或事件，同一个提交里改 openapi / events.md；改了用户看得到的行为，在 CHANGELOG「未发布」记一条。

## 检查

```powershell
cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run
cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npm run e2e   # 需要 Docker 服务和后端在跑
cd backend; ./gradlew test                                       # 约 1 分钟
```

## 踩过的坑

- 用户在局域网 IP（`http://192.168.50.17:5173`，2026-12 起的新电脑；旧电脑是 `.197`）上测试，不是安全上下文：没有 `navigator.clipboard`、
  没有 `crypto.randomUUID`，都要有退路。复制要在打开的 `<dialog>` 里做（`lib/clipboard.ts`），模态框外面拿不到焦点。
- 后端启动时设 `PUBLIC_URL=http://192.168.50.17:5173`，否则邮件里的设密码链接是 localhost，别的设备打不开。
  改了 Flyway 脚本或后端代码要重启 bootRun（先停 8080 端口上的进程）。
- localStorage 和 Cookie 按地址分开：localhost、127.0.0.1、局域网 IP 是三个互不相干的登录。
- 页面显示「连不上服务器」，或者已登录的浏览器一直转圈、没登录的却正常：多半是 Docker Desktop 停了（Postgres、Redis 在里面）。
  `docker info` 看一下，开 Docker Desktop 后 `docker compose -f deploy/compose.dev.yml up -d`，Redis 回来后后端要几秒才重新连上。
- 邮件限流：申请和邮件共用每个 IP 每小时 30 次。每次 e2e 申请 12 次，一小时最多约 2 次；申请返回 429 时清 Redis 里的 `chat:limit:mail:*`。设密码链接打不开的次数也按 IP 限（每小时失败 30 次，成功不算），429 时清 `chat:limit:link:ip:*`；
  开发时经 Vite 代理，所有客户端在后端看来都是 `::1`，共用一个桶。
- e2e 里建团队走 `frontend/e2e/helpers.ts` 的 `adminCreatesTeam(request, 名字, 成员 id, 负责人 id)`（管理员接口，没有邀请链接了），
  `newEmployee` 返回的 `id` 就是成员 id；找同事聊天用 `startChatThroughUi`（点「新聊天」按邮箱选人）。
- e2e 在 Windows 上用系统 Edge（`channel: 'msedge'`），不用下载浏览器。
- 原生 `<dialog>` + `showModal()` 做弹窗（`ui/Dialog.tsx`），自带焦点限制和 Esc。
- 浏览器推送（service worker、Notification）只在 https 或 localhost 下有，局域网 IP 上测不了，通知设置会显示原因。
  要测推送用 `http://localhost:5173`。VAPID 密钥没设环境变量时自动生成在 `backend/data/vapid.properties`，
  删了它所有设备要重新打开通知。上传的文件在 `backend/data/files/`。
- 开发时 vite-plugin-pwa 也生成 service worker（`frontend/dev-dist/`，不提交）。页面行为怪、像是旧代码时，
  先在开发者工具 Application → Service Workers 里注销再刷新。
- Vite 偶尔没发现用脚本改过的文件，页面还是旧的：`touch` 一下那个文件。
- Bash 的 heredoc 会吃掉反斜杠：要写含 `\` 的代码（正则、Java 字符串）用 Write 工具。
- 后端测试用 `RecordingPushGateway` 代替真的推送服务，endpoint 里带 `gone` 的模拟订阅失效。
- 桌面版（`desktop/`）：`CHAT_DESKTOP_DEBUG=1 npm run dev` 在终端打印外壳收到的未读数和通知；加 `--remote-debugging-port=9223`
  可以用 CDP 在页面里执行代码。Electron 的 Cookie 和浏览器分开，要在窗口里重新登录。开发版数据在 `%APPDATA%\chat-desktop-dev`，
  和安装版分开（共用时安装版开着，开发版拿不到单实例锁会直接退出）。桌面版的通知来自 WebSocket 的
  `notification` 事件（服务器按推送规则算好），不是浏览器推送。改了 `preload.ts` 要同步改 `frontend/src/desktop/bridge.ts`。
- 用 Python 改文件时，Windows 上 `open(p, 'w')` 会把换行写成 CRLF；有的文件本来就是 CRLF，按 `\n` 找不到原文。
  用 `newline=''` 读写，或者直接用 Edit 工具。
- 开发库 2026-12-04 按用户要求清空过，种子账号陈晨、王芳已经不存在。用户没要求时不要跑 `deploy/dev/seed-accounts.mjs`
  （空库上跑会重新建这两个账号）。以后他们回来了，测试时也不要用他们发消息、改设置：那是用户自己的测试数据。要发消息就让 e2e 申请新账号。
  清库前的备份在 `backend/data/backups/`（已被 .gitignore），清库步骤见 `docs/runbook.md`「清空开发数据」。
- 公司和账号（ADR-0018，取代 ADR-0017 的多公司部分）：只有一家公司 kunzz，邮箱加密码登录，没有公司 ID 和用户名；
  新人在 `/join` 申请（老的 `/join/<码>` 跳过来）、管理员批准，或管理员直接添加；两种都发设密码链接（72 小时、只能用一次，打开不算用掉，
  提交才算），设好直接登录，没有临时密码。管理员只有一种（接口角色值还叫 `superadmin`），没有 `/platform`。开发邮件进 Mailpit，
  e2e 从那里读设密码链接。后端第一次启动自动建 kunzz 里的管理员 `admin@chat.test`，
  密码在 `backend/data/dev-admin.properties`（删了重启会重新生成，不要写进任何地方）；e2e 和种子脚本靠它登录。
  `companies`、`company_id`、`username`、`platform_admin`、`must_change_password`、`temp_password_expires_at` 还在库里但不用了，不要再用它们。
  e2e 的新人都在 kunzz 里，每次跑会留下几个 e2e 的账号。开发库里旧的 `dev` 公司账号登录不了（只认 kunzz），是测试数据，不用管。
  正式环境要设 `PLATFORM_ADMIN_EMAIL`、`PLATFORM_ADMIN_NAME`（只在没有管理员时用，也是全员被锁在外面时的恢复办法）和 `prod` 配置，发信 SMTP 见 `docs/runbook.md`。
- 冲刺 5 之后桌面版的 `npm run dist` 第一次会从 GitHub 下载 NSIS 等打包工具（已经下载过，在 electron-builder 的缓存里）。
  打包输出在 `desktop/release/`，不要改回 `dist/`（TypeScript 输出在那里，会把整个 Electron 再打进安装包）。
  本机测自动更新的步骤见 `desktop/README.md`；测试用的第二个版本输出到 `release/next`，别新建 release 以外的文件夹（不在 .gitignore 里）。
- 服务器（chat.kunzzgroup.com）和别的服务共用一台 VPS：80/443 是 Hostinger 的 Traefik，聊天室用 `deploy/compose.traefik.yml` 挂在它后面。
  本机 `ssh chat-vps` 登录（deploy 用户，sudo 要密码，让用户自己输）。服务器上 compose 命令在 `/opt/chat/deploy` 里不写 `-f`（看 `.env` 的 `COMPOSE_FILE`）；
  仓库由部署脚本切到每次的提交，不要在服务器上 `git pull`。不碰别的容器、nginx、Traefik。`.env` 里的值不要打到屏幕上。
- 开发版和安装版的 AppUserModelID 不同（`app.chat.desktop.dev` / `app.chat.desktop`）：Electron 发通知时会自动建开始菜单快捷方式，
  共用一个 id 会让装好的 Chat 在任务栏上显示成 Electron。
- 头像照片存在 `backend/data/avatars/`（`chat.avatars.root`，环境变量 `CHAT_AVATARS_ROOT`，测试里 `build/test-avatars`），
  上传的文件在旁边的 `backend/data/files/`。图片处理（认文件头、缩放、去元数据）在 `shared/image/Images.java`：identity（头像）和 file（缩略图）都用，
  放在 file 里会让 identity 依赖 file、模块成环（file 经 team 已经依赖 identity），`ModularityTests` 过不了。正式环境头像在文件卷的 `avatars` 子目录，跟着文件一起备份，见 runbook。

## 和用户合作

- 用户说中文，回复用中文。
- 只在用户要求时提交；提交信息结尾加 `Co-Authored-By`。不要提交 `.vscode/settings.json`（用户自己的编辑器设置）。
- 种子账号的密码在 `deploy/dev/seed-accounts.mjs` 顶部，dev 管理员的密码在 `backend/data/dev-admin.properties`，回复里都不要写出来，指向这些文件。
