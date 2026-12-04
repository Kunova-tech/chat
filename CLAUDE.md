# 给 Claude 的项目说明

Teams 风格的团队聊天室。怎么跑、目录是什么见 [README.md](README.md)，设计决定见 [docs/](docs/)。
这里只记开工前要知道、从代码里不容易看出来的东西。

## 开工前先看

- [CHANGELOG.md](CHANGELOG.md) 的「未发布」：上次提交之后改了什么还没提交。
- `git log` 和 `git status`：每个 Sprint 一个提交，提交信息分 Backend / Frontend / Docs 写了改动清单。
- 动到哪块就读哪份：接口 `docs/api/openapi.yaml`，推送事件 `docs/events.md`，同步规则 ADR-0015，
  权限 ADR-0010，数据访问 ADR-0014（JdbcClient，不用 JPA），浏览器推送 ADR-0016。

## 代码在哪

- 后端模块（Spring Modulith，边界由 `ModularityTests` 检查）：`backend/src/main/java/app/chat/<模块>/`，
  模块对外的东西放模块根包，其他放 `internal/`。模块之间用事件（`TeamEvents`、`UserEvents`），不直接调对方 internal。
  - identity：账号、登录、邮件；team：团队、成员、邀请；conversation：会话、消息、表情、@；realtime：推送、在线。
  - file：上传下载、缩略图（实现 conversation 的 `MessageAttachments`）；search：只读 SQL 搜索；
    notification：浏览器推送和免打扰（听 `MessageEvents.MessagePosted`，ADR-0016）。
- 数据库只能加新的 Flyway 脚本：`backend/src/main/resources/db/migration/V<n>__*.sql`，不改旧脚本。
- 前端：`frontend/src/` 按功能分（auth、teams、chat、profile、search、notifications、desktop），接口在 `api/`，文字在 `i18n/zh.ts` 和 `en.ts`（两份都要加），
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

- 用户在局域网 IP（`http://192.168.50.197:5173`）上测试，不是安全上下文：没有 `navigator.clipboard`、
  没有 `crypto.randomUUID`，都要有退路。复制要在打开的 `<dialog>` 里做（`lib/clipboard.ts`），模态框外面拿不到焦点。
- 后端启动时设 `PUBLIC_URL=http://192.168.50.197:5173`，否则邀请和邮件链接是 localhost，别的设备打不开。
  改了 Flyway 脚本或后端代码要重启 bootRun（先停 8080 端口上的进程）。
- localStorage 和 Cookie 按地址分开：localhost、127.0.0.1、局域网 IP 是三个互不相干的登录。
- 页面显示「连不上服务器」，或者已登录的浏览器一直转圈、没登录的却正常：多半是 Docker Desktop 停了（Postgres、Redis 在里面）。
  `docker info` 看一下，开 Docker Desktop 后 `docker compose -f deploy/compose.dev.yml up -d`，Redis 回来后后端要几秒才重新连上。
- 邮件限流：每个 IP 每小时 30 封。连续跑 e2e 收不到验证邮件时，清 Redis 里的 `chat:limit:mail:*`。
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
- 测试时不要用种子账号（陈晨、王芳）发消息、改设置：那是用户自己的测试数据。要发消息就让 e2e 注册新账号。
- 冲刺 5 之后桌面版的 `npm run dist` 第一次会从 GitHub 下载 NSIS 等打包工具（已经下载过，在 electron-builder 的缓存里）。
  打包输出在 `desktop/release/`，不要改回 `dist/`（TypeScript 输出在那里，会把整个 Electron 再打进安装包）。
  本机测自动更新的步骤见 `desktop/README.md`；测试用的第二个版本输出到 `release/next`，别新建 release 以外的文件夹（不在 .gitignore 里）。
- 开发版和安装版的 AppUserModelID 不同（`app.chat.desktop.dev` / `app.chat.desktop`）：Electron 发通知时会自动建开始菜单快捷方式，
  共用一个 id 会让装好的 Chat 在任务栏上显示成 Electron。

## 和用户合作

- 用户说中文，回复用中文。
- 只在用户要求时提交；提交信息结尾加 `Co-Authored-By`。不要提交 `.vscode/settings.json`（用户自己的编辑器设置）。
- 测试账号的密码在 `deploy/dev/seed-accounts.mjs` 顶部，回复里不要写出来，指向这个文件。
