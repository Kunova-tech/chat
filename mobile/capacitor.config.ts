import type { CapacitorConfig } from '@capacitor/cli'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

// 外壳打开的网站。正式版默认 chat.kunzzgroup.com；开发版打包前设 CHAT_APP_URL=http://局域网IP:5173（只有开发版允许 http）
const appUrl = process.env.CHAT_APP_URL ?? 'https://chat.kunzzgroup.com'

// www 是生成的（不提交）：「连不上服务器」页在 https://localhost 上，取不到别的文件也没有外壳接口，
// 所以每次 cap sync 时把网站地址直接写进页面，重试时回到那里
mkdirSync(new URL('./www/', import.meta.url), { recursive: true })
const offline = readFileSync(new URL('./offline.template.html', import.meta.url), 'utf8')
writeFileSync(new URL('./www/offline.html', import.meta.url), offline.replaceAll('__CHAT_APP_URL__', JSON.stringify(appUrl)))
writeFileSync(new URL('./www/index.html', import.meta.url), offline.replaceAll('__CHAT_APP_URL__', JSON.stringify(appUrl)))

const config: CapacitorConfig = {
  appId: 'app.chat.mobile',
  appName: 'Chat',
  // www 里只有「连不上服务器」页，网页本身每次从服务器拿（不把网页打包进 APK，见设计文档）
  webDir: 'www',
  server: {
    url: appUrl,
    allowNavigation: [new URL(appUrl).host],
    cleartext: appUrl.startsWith('http://'),
    errorPath: 'offline.html',
  },
  plugins: {
    // 系统栏一开始按网页默认的深色配（浅色图标）；网页加载完用 ChatShell.setTheme 改
    SystemBars: { style: 'DARK' },
  },
  android: {
    // 网页和服务器靠它认出是 App（下载入口、以后可能的 CSP 放宽）
    appendUserAgent: `ChatApp/${version}`,
  },
  ios: {
    appendUserAgent: `ChatApp/${version}`,
    // 网页自己用 env(safe-area-inset-*) 让开刘海和底部横条
    contentInset: 'never',
  },
}

export default config
