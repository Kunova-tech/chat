import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// 开发时把接口和 WebSocket 转发给本机的 Spring Boot（默认 8080 端口），浏览器只看到一个域名。
// 两个工作树同时开发时，另一个后端可以开在别的端口：CHAT_BACKEND_URL=http://localhost:8081
const backend = process.env.CHAT_BACKEND_URL ?? 'http://localhost:8080'

// 「设置 → 关于」里显示的网页版本：哪个提交、什么时候打包的。
// 部署时 Docker 里没有 .git，由 CI 经构建参数 APP_COMMIT 传进来；本机开发时问 git，问不到写 dev
function commit(): string {
  const fromCi = process.env.APP_COMMIT?.trim()
  if (fromCi) return fromCi.slice(0, 7)
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev'
  } catch {
    return 'dev'
  }
}

export default defineConfig({
  build: {
    rolldownOptions: {
      output: {
        // 很少变的第三方库单独成文件：平常更新只重下我们自己的代码。
        // 只放一打开就要用的；通话库另放一块，打开通话才执行。别的库不写在这里，跟着用它的页面走
        codeSplitting: {
          groups: [
            { name: 'livekit', test: /[\\/]node_modules[\\/](livekit-client|@livekit)[\\/]/ },
            {
              name: 'vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|@tanstack|i18next|react-i18next|zustand|@stomp|@dnd-kit)[\\/]/,
            },
          ],
        },
      },
    },
  },
  plugins: [
    react(),
    {
      // 版本写在 index.html 里，不写进代码（原因见 lib/version.ts）
      name: 'app-version',
      transformIndexHtml: () => [
        { tag: 'meta', attrs: { name: 'app-version', content: `${commit()} ${new Date().toISOString()}` }, injectTo: 'head' as const },
      ],
    },
    VitePWA({
      registerType: 'autoUpdate',
      // 自己在 main.tsx 里注册：要定时检查新版本，换版本时也不能在人打字时突然刷新
      injectRegister: false,
      workbox: {
        // 新版本下载完马上接管。autoUpdate 本来会自己打开这两个，但上面 injectRegister: false 时插件不打开：
        // 新版本会一直排队等所有窗口都关掉，刷新也换不上，「有新版本」的提示也不出来
        skipWaiting: true,
        clientsClaim: true,
        // 预缓存的名字（默认 workbox）。2026-12-22 改过一次：有的手机把网页当成样式文件存了下来，
        // 文件名没变就不会重新下载，换个名字让所有设备丢掉旧的、全部重下
        cacheId: 'chat',
        // 浏览器推送和点通知打开会话（public/push-sw.js）
        importScripts: ['/push-sw.js'],
        // 接口和文件地址不能被换成 index.html：在新标签打开图片、下载文件都走网络
        navigateFallbackDenylist: [/^\/api\//, /^\/ws/, /^\/actuator/],
        // 表情图片（public/emoji/，近 1900 张）不预先下载：用到哪张下载哪张，下载过的存起来，断网也能看
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/emoji/'),
            handler: 'CacheFirst',
            options: { cacheName: 'emoji', expiration: { maxEntries: 2500 } },
          },
        ],
      },
      // 开发时也注册 service worker，在 localhost 上能测通知（局域网 IP 不是安全上下文，浏览器不会注册）
      devOptions: { enabled: true, navigateFallbackAllowlist: [/^\/$/] },
      manifest: {
        name: 'Chat',
        short_name: 'Chat',
        start_url: '/',
        display: 'standalone',
        background_color: '#0c1628',
        theme_color: '#0c1628',
        // PNG 由 scripts/make-icons.mjs 从 favicon.svg 生成：手机装到主屏幕要用 PNG
        icons: [
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': backend,
      '/actuator': backend,
      '/ws': { target: backend, ws: true },
    },
  },
  test: {
    environment: 'jsdom',
    // e2e/ 下是 Playwright 的测试，不归 vitest 跑
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    // 每个测试最多 20 秒（默认 5 秒）：电脑忙时整页渲染慢，和上面 findBy 等 5 秒配套
    testTimeout: 20_000,
  },
})
