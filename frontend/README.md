# 前端

React · TypeScript · Vite · PWA。网页版、手机 PWA 和 Windows 桌面版共用这套代码。

```powershell
npm install
npm run dev      # http://localhost:5173，接口转发到 localhost:8080
npm test
npm run build
```

- 界面文字放在 `src/i18n/`，不要直接写在组件里。
- 接口调用都经过 `src/api/client.ts`。
- WebSocket 只用来接收推送，发消息走 HTTP（见 docs/adr）。
