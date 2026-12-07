import { defineConfig } from '@playwright/test'

// 端到端测试：两个用户在两个浏览器里聊天，检查对方 1 秒内看到。
// 需要本机的后端（8080）、Mailpit（8025）和数据库在跑：见 README「端到端测试」。
// 前端开发服务器没开的话这里会自动开一个。
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173'
// Windows 上默认用系统自带的 Edge，不用另外下载浏览器；E2E_CHANNEL=chromium 用 Playwright 自带的 Chromium
const wanted = process.env.E2E_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : 'chromium')
const channel = wanted === 'chromium' ? undefined : wanted

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL,
    locale: 'zh-CN',
    channel,
    trace: 'retain-on-failure',
    // 通话测试：用假的麦克风、摄像头（测试画面和提示音），也不弹「允许使用麦克风」
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
  webServer: {
    command: 'npm run dev -- --port 5173 --strictPort',
    url: baseURL,
    reuseExistingServer: true,
    timeout: 60_000,
  },
})
