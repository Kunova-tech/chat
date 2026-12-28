import '@fontsource-variable/dm-sans'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App.tsx'
import { adoptUser } from './api/account'
import './i18n'
import { startLocalCache } from './chat/localCache'
import { warmFromAddress } from './chat/useWarmConversation'
import { desktop } from './desktop/bridge'
import { isBusyForRestart, onTakeover, watchForUpdates } from './lib/appUpdate'
import { watchStyles } from './lib/styleRepair'
import { isNativeApp } from './native/bridge'
import { installAudioUnlock } from './notifications/audioUnlock'
import './lib/theme'
import './lib/appearance'
import './styles/tokens.css'
import './styles/base.css'
import './styles/controls.css'
// 外观设置要盖过上面的变量，放在后面
import './styles/appearance.css'

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: true, retry: 1 } },
})

// 本机存着的会话列表、最近的消息：读出来先显示，同时照常去服务器拉（chat/localCache.ts）。要在下面提前拉消息之前开始
startLocalCache(queryClient, adoptUser)

// 一打开就是某个会话（点通知打开 App、打开会话链接）：消息和会话列表现在就开始拉，不等登录检查
warmFromAddress(queryClient, location.pathname)

// service worker：离线缓存、浏览器推送。新版本上线后定时发现、换上（见 lib/appUpdate.ts）
registerSW({
  immediate: true,
  onNeedReload: () => void onTakeover(),
  onRegisteredSW: (_url, registration) => {
    if (registration) watchForUpdates(() => void registration.update().catch(() => {}))
  },
})

// 桌面版（0.7.0 起）没人用的时候自己装新版本，装之前来问忙不忙
desktop?.setBusyCheck?.(isBusyForRestart)

// 换新版本时样式文件偶尔没拿到，页面会变成没有样式的样子：发现了就自己重新拿（开发时样式由 Vite 插进页面，不用查）
if (import.meta.env.PROD) watchStyles()

// iPhone 上铃声、提示音要先在一次点按里解锁播放器才放得出来
installAudioUnlock()

// 安卓 App 里不要网页自己的加载 logo（index.html）：App 自己画了，两个位置差一点，露出来像抖一下
if (isNativeApp) document.querySelector('.boot-splash')?.remove()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
)
