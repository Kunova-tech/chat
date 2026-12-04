# Chat

和 Teams 差不多的团队聊天室：团队和频道、私聊和小群、引用回复、表情、文件、搜索、通知，
网页、手机 PWA 和 Windows 桌面版三端通用。

完整计划和每个设计决定见 [docs/architecture.md](docs/architecture.md) 和 [docs/adr/](docs/adr/)，
每次改了什么见 [CHANGELOG.md](CHANGELOG.md)。

## 目录

| 目录 | 内容 |
| --- | --- |
| `backend/` | Spring Boot 4 · Java 25 · Gradle。按模块分包，模块边界由测试检查 |
| `frontend/` | React · TypeScript · Vite · PWA |
| `desktop/` | Electron 外壳：托盘、开机启动、原生通知、自动更新 |
| `deploy/` | Docker Compose、Caddy、备份脚本 |
| `docs/` | 架构说明、ADR、接口契约、事件格式、运维手册 |

## 本地跑起来

需要：Docker Desktop、Node 24、任意 JDK 17 以上（Gradle 会自动下载 Java 25）。

```powershell
# 1. 启动 PostgreSQL、Redis、Mailpit、Adminer（上传的文件存在 backend/data/files）
docker compose -f deploy/compose.dev.yml up -d

# 2. 启动后端（http://localhost:8080）
cd backend; ./gradlew bootRun

# 3. 另开一个终端，启动前端（http://localhost:5173）
cd frontend; npm install; npm run dev

# 4. 可选：启动桌面版，加载本地前端
cd desktop; npm install; npm run dev
```

本地网址：

| 网址 | 内容 |
| --- | --- |
| http://localhost:5173 | 聊天室（前端） |
| http://localhost:8025 | Mailpit：批准申请后的临时密码、重设密码的邮件都在这里收 |
| http://localhost:8081 | Adminer：在浏览器里看数据库。系统选 PostgreSQL，服务器 `postgres`，用户名、密码、数据库都是 `chat` |

也可以用 DBeaver、pgAdmin 或 VS Code 的 PostgreSQL 插件连 `localhost:5432`（用户名、密码、数据库都是 `chat`）。

开发库是空的（比如刚清空过）时，用开发用的平台管理员 `admin@dev` 登录，密码在 `backend/data/dev-admin.properties`
（后端第一次启动时生成）。新人在登录页点「申请账号」，填公司 ID（开发库里是 `dev`）申请；也可以直接打开 `/join/<公司ID>`。

### 测试账号和多台设备一起测

```powershell
# 创建两个测试账号（陈晨、王芳），放进同一个「测试团队」（账号密码在脚本顶部）。
# 开发库清空后再跑会重新建这两个账号，需要时再跑；先要后端跑过一次（生成 backend/data/dev-admin.properties）
node deploy/dev/seed-accounts.mjs
```

要让同一个 Wi-Fi 下的手机或另一台电脑打开，前端用 `npm run dev:lan` 启动，
后端启动前设置 `$env:PUBLIC_URL = "http://<本机局域网 IP>:5173"`（这样邀请链接里是能打开的地址）。
另一台设备打开 `http://<本机局域网 IP>:5173`。

同一台电脑上想同时登录两个账号：一个窗口开 `http://localhost:5173`，另一个开 `http://127.0.0.1:5173`
（两个地址的 Cookie 互不影响），或者用浏览器的无痕窗口。

试浏览器通知：用 `http://localhost:5173` 打开（局域网 IP 的 http 地址浏览器不给通知权限），
个人资料页「通知」里打开并点「发一条测试通知」。然后关掉这个页面，用另一个账号 @你，应该弹出系统通知。

试断线补齐：在一台设备上断网（拔网线、关 Wi-Fi，或开发者工具 Network 里选 Offline）30 秒，
期间两边都发几条消息，再恢复网络。两边的消息应该一样多、顺序一样，断网时写的消息会自动发出。

## 测试

```powershell
cd backend; ./gradlew test      # 包含模块边界检查；开着 Docker 时还会用真实数据库启动整个应用
cd frontend; npm test; npm run lint
```

### 端到端测试

两个用户在两个浏览器里：新人在登录页点「申请账号」填公司 ID 申请、超级管理员批准、用邮件里的临时密码登录并改密码，再在欢迎页建团队或粘贴邀请链接加入，然后发消息并 @对方、加表情、引用回复、编辑、撤回，
每一步检查另一边 **1 秒内** 看到。先按「本地跑起来」启动 Docker 服务和后端（前端没开会自动开）：

```powershell
cd frontend; npm run e2e
```

Windows 上默认用系统自带的 Edge，不用下载浏览器。其他系统和 CI 用 Playwright 自带的 Chromium，先 `npx playwright install chromium`；
在 Windows 上想用它时设 `$env:E2E_CHANNEL='chromium'`。每次跑都在 `dev` 公司里申请新的随机账号（用户名登录，如 `xxx@dev`，邮件从 Mailpit 读临时密码），
不影响测试账号；每次会留下几个 dev 公司的账号和一家 `e2e<时间>` 公司。注意申请和邮件共用「每个 IP 每小时 30 次」的额度，
每跑一次 e2e 申请 6 次，一小时最多跑 5 次左右；申请返回 429 时清 Redis 里的 `chat:limit:mail:*`。

## 规则

- main 分支永远可以部署。功能分支开 PR，至少一人 review，CI 全绿才能合并。
- 改了架构就补一页 ADR；改了接口或推送事件就同步改 `docs/api/openapi.yaml` 或 `docs/events.md`。
- 数据库结构只通过 `backend/src/main/resources/db/migration/` 里的 Flyway 脚本修改。
- 密钥只放在服务器的 `.env`，不进仓库。
