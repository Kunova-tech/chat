// 网页版「安装为应用」（PWA）：Chrome、Edge 能把网页装成独立窗口，有自己的开始菜单和任务栏图标。
// 桌面版安装包没有代码签名，杀毒软件会拦（docs/runbook.md「发布桌面版新版本」），所以 Windows 上优先推荐这个。
import { useSyncExternalStore } from 'react'

/** Chrome、Edge 的 beforeinstallprompt 事件，标准类型里没有 */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/** 现在是不是在装好的应用窗口里（不是普通的浏览器标签页） */
export function isInstalledApp(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(display-mode: standalone)').matches
}

let pending: InstallPromptEvent | null = null
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())

// 浏览器觉得能装时，页面一打开就发这个事件，可能早于 React 渲染，所以在 main.tsx 里最先引入这个文件
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    // 不让浏览器自己弹横幅，等用户点我们的按钮
    e.preventDefault()
    pending = e as InstallPromptEvent
    changed()
  })
  window.addEventListener('appinstalled', () => {
    pending = null
    changed()
  })
}

/** 浏览器同意安装时返回一个函数，点了弹出浏览器的安装确认框；不能装（已经装了、Firefox、不是 https）时是 null */
export function useInstallApp(): (() => Promise<void>) | null {
  const event = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => pending,
    () => null,
  )
  if (!event) return null
  return async () => {
    await event.prompt()
    // 每个事件只能弹一次；用户取消了，浏览器以后会再发一个新的
    pending = null
    changed()
  }
}

/** 装好的应用在任务栏图标上显示未读数。浏览器不支持（Firefox、普通标签页里没效果）时什么都不做 */
export function setAppBadge(count: number) {
  if (typeof navigator === 'undefined' || !('setAppBadge' in navigator)) return
  const done = count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()
  // 没权限、窗口不支持角标时会拒绝，不影响别的
  done.catch(() => {})
}
