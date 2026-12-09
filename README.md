# Chat

和 Teams 差不多的团队聊天室：公司里任何同事都能直接私聊或建小群，团队（管理员建）里放频道，引用回复、表情、文件、搜索、通知，
网页、手机（PWA 或安卓 App）和 Windows 桌面版通用。

完整计划和每个设计决定见 [docs/architecture.md](docs/architecture.md) 和 [docs/adr/](docs/adr/)，
每次改了什么见 [CHANGELOG.md](CHANGELOG.md)。

## 目录

| 目录 | 内容 |
| --- | --- |
| `backend/` | Spring Boot 4 · Java 25 · Gradle。按模块分包，模块边界由测试检查 |
| `frontend/` | React · TypeScript · Vite · PWA |
| `desktop/` | Electron 外壳：托盘、开机启动、原生通知、自动更新 |
| `mobile/` | 安卓 App（Capacitor 外壳）：推送、打开时验证身份、分享进来、链接进 App、自己更新，见 [mobile/README.md](mobile/README.md) |
| `deploy/` | Docker Compose、Caddy、LiveKit（通话）配置、备份脚本 |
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

# 5. 可选：安卓 App 的开发版，装到模拟器或手机上（要 Android SDK，见 mobile/README.md）
```

本地网址：

| 网址 | 内容 |
| --- | --- |
| http://localhost:5173 | 聊天室（前端） |
| http://localhost:8025 | Mailpit：添加员工时的临时密码、重设密码的邮件都在这里收 |
| http://localhost:8081 | Adminer：在浏览器里看数据库。系统选 PostgreSQL，服务器 `postgres`，用户名、密码、数据库都是 `chat` |

也可以用 DBeaver、pgAdmin 或 VS Code 的 PostgreSQL 插件连 `localhost:5432`（用户名、密码、数据库都是 `chat`）。

开发库是空的（比如刚清空过）时，用开发用的管理员 `admin@chat.test` 登录，密码在 `backend/data/dev-admin.properties`
（后端第一次启动时生成）。邮箱加密码登录，没有公司 ID 和用户名。新人不能自己申请：管理员在后台「员工」页添加（显示名称、邮箱、电话、部门），邮件里是临时密码，第一次登录先换成自己的密码（ADR-0024）。

### 测试账号和多台设备一起测

```powershell
# 创建两个测试账号（陈晨、王芳），由 admin@chat.test 建「测试团队」把他们放进去，陈晨是负责人（账号密码在脚本顶部）。
# 开发库清空后再跑会重新建这两个账号，需要时再跑；先要后端跑过一次（生成 backend/data/dev-admin.properties）
node deploy/dev/seed-accounts.mjs
```

要让同一个 Wi-Fi 下的手机或另一台电脑打开，前端用 `npm run dev:lan` 启动，
后端启动前设置 `$env:PUBLIC_URL = "http://<本机局域网 IP>:5173"`（这样邮件里的登录地址和链接是能打开的地址）。
另一台设备打开 `http://<本机局域网 IP>:5173`。

同一台电脑上想同时登录两个账号：一个窗口开 `http://localhost:5173`，另一个开 `http://127.0.0.1:5173`
（两个地址的 Cookie 互不影响），或者用浏览器的无痕窗口。

试浏览器通知：用 `http://localhost:5173` 打开（局域网 IP 的 http 地址浏览器不给通知权限），
「设置 → 通知」（点左下角头像进设置，`/settings/notifications`）里打开并点「发一条测试通知」。然后关掉这个页面，用另一个账号 @你，应该弹出系统通知。

试断线补齐：在一台设备上断网（拔网线、关 Wi-Fi，或开发者工具 Network 里选 Offline）30 秒，
期间两边都发几条消息，再恢复网络。两边的消息应该一样多、顺序一样，断网时写的消息会自动发出。

## 测试

```powershell
cd backend; ./gradlew test      # 包含模块边界检查；开着 Docker 时还会用真实数据库启动整个应用
cd frontend; npm test; npm run lint
```

### 端到端测试

新人由管理员添加，用邮件里的临时密码登录、换成自己的密码。覆盖的场景：

- 两个不在任何团队的新人，一个点「新聊天」找到另一个，实时发消息并 @对方、加表情、引用回复、编辑、撤回，每一步检查另一边 **1 秒内** 看到；
- 管理员在后台建团队、加两个人、指定一个负责人，负责人建频道，成员加入频道发消息，成员看不到「新建频道」；
- 私聊里发图片和文件，用全局搜索找到；头像上传裁剪；长名字在窄窗口里不撑破页面。

团队只能由管理员建，所以 e2e 里建团队走管理员接口（`helpers.ts` 的 `adminCreatesTeam`）。先按「本地跑起来」启动 Docker 服务和后端（前端没开会自动开）：

```powershell
cd frontend; npm run e2e
```

Windows 上默认用系统自带的 Edge，不用下载浏览器。其他系统和 CI 用 Playwright 自带的 Chromium，先 `npx playwright install chromium`；
在 Windows 上想用它时设 `$env:E2E_CHANNEL='chromium'`。每次跑都由 admin@chat.test 添加新的随机邮箱账号（从 Mailpit 读临时密码），
不影响测试账号；每次会留下几个 e2e 的账号。管理员发的邮件按收件人限流（同一邮箱每小时 5 封），每个 e2e 账号只收一封，不会撞上；
忘记密码、设密码链接按 IP 限流，返回 429 时清 Redis 里的 `chat:limit:mail:*`（和 `chat:limit:link:ip:*`）。

## 规则

- main 分支永远可以部署。功能分支开 PR，至少一人 review，CI 全绿才能合并。
- 改了架构就补一页 ADR；改了接口或推送事件就同步改 `docs/api/openapi.yaml` 或 `docs/events.md`。
- 数据库结构只通过 `backend/src/main/resources/db/migration/` 里的 Flyway 脚本修改。
- 密钥只放在服务器的 `.env`，不进仓库。
