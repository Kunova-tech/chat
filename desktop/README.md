# 桌面版（Windows）

Electron 外壳，加载线上网页版（ADR-013）。外壳本身只管：托盘常驻、开机自启、原生通知、
任务栏未读数、单实例、点邀请链接唤起、自动更新。

```powershell
npm install
npm run dev     # 加载 http://localhost:5173，先在 frontend 里 npm run dev
npm test        # 链接白名单、邀请链接解析等纯函数的测试
npm run dist    # 打 Windows 安装包到 dist/，正式发布前必须配置代码签名
```

网页通过 `window.chatDesktop` 调用外壳（定义在 `src/preload.ts`，前端类型见
`frontend/src/desktop/bridge.ts`）。开发模式不会写入开机启动项，只有安装版才会。
