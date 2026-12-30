import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

// 网页只能通过这几个接口和桌面外壳交流（ADR-0013）。不要在这里暴露 ipcRenderer 本身。
// 前端的类型定义在 frontend/src/desktop/bridge.ts，两边一起改。

/** 任务栏图标右下角的红色角标：16×16，超过 99 写 99+ */
function drawBadge(count: number): string | null {
  try {
    const size = 32 // 画大一点再让系统缩小，高分屏上清楚
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = '#e5484d'
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2)
    ctx.fill()
    const label = count > 99 ? '99+' : String(count)
    ctx.fillStyle = '#fff'
    ctx.font = `700 ${label.length >= 3 ? 13 : label.length === 2 ? 17 : 21}px "Segoe UI", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, size / 2, size / 2 + 1)
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

/**
 * Mac 版（ADR-0033）没有这几样，干脆不给网页，网页看见没有就照旧外壳的样子做：
 * - 自己画的标题栏（Mac 用系统标题栏，左上角红黄绿按钮会盖住网页画的）：没有 setTitleBarTheme，网页画普通顶栏
 * - 开机时在后台运行（Mac 的登录项带不了参数）：没有 getStartInBackground，设置里不显示这一项
 * 截图两边都有（Mac 是 ADR-0034）；Mac 另外有截图要的权限
 */
const isWindows = process.platform === 'win32'
const isMac = process.platform === 'darwin'

/** 网页给的「现在忙不忙」：外壳想自己装新版本时来问，没给就当忙 */
let busyCheck: (() => boolean) | null = null
if (isWindows) {
  ipcRenderer.on('update:ask', () => {
    let busy = true
    try {
      if (busyCheck) busy = busyCheck() !== false
    } catch {
      // 问不出来当忙
    }
    ipcRenderer.send('update:busy', busy)
  })
}

const windowsOnly = {
  /** 0.7.0 起：外壳在没人用的时候自己装新版本，装之前用它问网页忙不忙 */
  setBusyCheck: (check: () => boolean) => {
    busyCheck = check
  },
  /** 0.7.0 起：已经下载好、等重启的新版本；没有是 null。Mac 装不了自己（ADR-0033），不给这几样，网页自己查清单 */
  getUpdate: (): Promise<{ version: string } | null> => ipcRenderer.invoke('update:get'),
  /** 新版本下载好了。返回取消监听的函数 */
  onUpdateReady: (callback: (update: { version: string }) => void) => {
    const listener = (_event: IpcRendererEvent, update: unknown) => {
      const version = typeof update === 'object' && update !== null ? (update as { version?: unknown }).version : undefined
      if (typeof version === 'string') callback({ version })
    }
    ipcRenderer.on('update:ready', listener)
    return () => ipcRenderer.removeListener('update:ready', listener)
  },
  /** 重启并装上下载好的新版本 */
  installUpdate: () => ipcRenderer.send('update:install'),
  /** 0.2.0 起：开机时在后台运行（只在托盘，不打开窗口）。默认关，开机打开窗口，像 Teams */
  getStartInBackground: (): Promise<boolean> => ipcRenderer.invoke('autostart:background:get'),
  setStartInBackground: (background: boolean): Promise<boolean> => ipcRenderer.invoke('autostart:background:set', background),
  /** 0.1.17 起：右上角的系统按钮底色透明，网页的标题栏可以透明（旧外壳没有这一项，网页就把标题栏画成和按钮一样的纯色） */
  titleBarClear: true,
  /** 网页的深浅色，外壳用它给右上角的系统按钮配色 */
  setTitleBarTheme: (theme: 'dark' | 'light') => ipcRenderer.send('titlebar:theme', theme === 'light' ? 'light' : 'dark'),
}

const snip = {
  /** 截图：网页里点剪刀时调，外壳直接盖全屏框选（不弹「选择要共享的内容」） */
  startSnip: () => ipcRenderer.send('snip:start'),
  /**
   * 框选后点了「发到聊天」（或从剪刀开始的点了「完成」）：外壳把 PNG 交给网页。
   * annotated：在框选窗口里已经标注好了，直接放进输入框。返回取消监听的函数
   */
  onSnipShot: (callback: (png: Uint8Array, info: { annotated: boolean }) => void) => {
    const listener = (_event: IpcRendererEvent, png: unknown, info: unknown) => {
      const annotated = typeof info === 'object' && info !== null && (info as { annotated?: unknown }).annotated === true
      if (png instanceof Uint8Array) callback(png, { annotated })
    }
    ipcRenderer.on('snip:shot', listener)
    return () => ipcRenderer.removeListener('snip:shot', listener)
  },
  getSnipShortcut: (): Promise<SnipShortcutState | null> => ipcRenderer.invoke('snip:shortcut:get'),
  setSnipShortcut: (shortcut: string): Promise<SnipShortcutState | null> => ipcRenderer.invoke('snip:shortcut:set', String(shortcut)),
}

const macOnly = {
  /** 截图要的权限开了没有：屏幕录制（必须）、辅助功能（框浏览器里的网页） */
  getSnipPermissions: (): Promise<{ screen: boolean; accessibility: boolean } | null> => ipcRenderer.invoke('snip:permissions:get'),
  /** 打开系统设置里对应的那一页 */
  openSnipPermission: (kind: 'screen' | 'accessibility') =>
    ipcRenderer.send('snip:permissions:open', kind === 'accessibility' ? 'accessibility' : 'screen'),
}

contextBridge.exposeInMainWorld('chatDesktop', {
  /** 有 Mac 版以后的外壳才有：外壳跑在哪种电脑上。之前的外壳没有，都是 Windows */
  platform: process.platform === 'darwin' ? 'mac' : 'windows',
  ...(isWindows ? windowsOnly : {}),
  ...(isWindows || isMac ? snip : {}),
  ...(isMac ? macOnly : {}),
  setUnreadCount: (count: number) => {
    const n = Number.isInteger(count) && count > 0 ? count : 0
    ipcRenderer.send('unread:set', { count: n, badge: n > 0 ? drawBadge(n) : null })
  },
  /** icon 是发消息人的头像照片（data:image/jpeg），主进程会再检查一遍，不合格就用应用图标 */
  notify: (notice: { title: string; body: string; url?: string; mention?: boolean; icon?: string; key?: string; silent?: boolean }) =>
    ipcRenderer.send('notify', {
      title: notice.title,
      body: notice.body,
      url: notice.url,
      mention: notice.mention === true,
      icon: typeof notice.icon === 'string' ? notice.icon : undefined,
      key: typeof notice.key === 'string' ? notice.key : undefined,
      silent: notice.silent === true,
    }),
  /** 点了系统通知：外壳让网页跳到对应的会话。返回取消监听的函数 */
  onNavigate: (callback: (url: string) => void) => {
    const listener = (_event: IpcRendererEvent, url: unknown) => {
      if (typeof url === 'string') callback(url)
    }
    ipcRenderer.on('navigate', listener)
    return () => ipcRenderer.removeListener('navigate', listener)
  },
  getAutostart: (): Promise<boolean> => ipcRenderer.invoke('autostart:get'),
  setAutostart: (enabled: boolean): Promise<boolean> => ipcRenderer.invoke('autostart:set', enabled),
  getInfo: (): Promise<{ version: string; packaged: boolean } | null> => ipcRenderer.invoke('app:info'),
  /** 整台电脑没动键盘鼠标的秒数，以及是否锁屏 / 睡眠中 */
  getIdle: (): Promise<{ idleSeconds: number; locked: boolean } | null> => ipcRenderer.invoke('idle:get'),
  /** 剪贴板里现在那张图（PNG），只有图片、没有文字时才给；没有、太大、窗口不在前台是 null */
  readClipboardImage: (): Promise<Uint8Array | null> => ipcRenderer.invoke('clipboard:image'),
  /** 0.1.17 起：这个会话看过了，收掉它在通知中心里的通知（key 和 notify 时给的一样，是会话 id） */
  clearNotices: (key: string) => ipcRenderer.send('notify:clear', String(key)),
  /** 0.2.0 起：打开 Windows 的「设置 → 系统 → 通知」（横幅、勿扰都在那里）；Mac 上是「系统设置 → 通知」 */
  openNotificationSettings: () => ipcRenderer.send('notify:settings'),
  /** 0.3.0 起（true）：系统通知可以不出声（notify 带 silent），网页自己放选好的提示音；来电通知也不出声，铃声由网页放 */
  pageSounds: true,
  /** 来电：窗口不在前台时弹系统通知、任务栏闪；点通知把窗口提到前台 */
  ringing: (info: { title: string; body: string }) =>
    ipcRenderer.send('ringing:start', { title: String(info?.title ?? ''), body: String(info?.body ?? '') }),
  stopRinging: () => ipcRenderer.send('ringing:stop'),
  /** 0.8.0 起：「下载」列表。owner 是登录的账号 id，下的东西记在这个人名下；返回这个人在这台电脑上下过的，新的在前 */
  getDownloads: (owner: string): Promise<DownloadView[]> => ipcRenderer.invoke('downloads:get', String(owner)),
  /** 列表变了（开始下、下了多少、下完、清空）。返回取消监听的函数 */
  onDownloads: (callback: (list: DownloadView[]) => void) => {
    const listener = (_event: IpcRendererEvent, list: unknown) => {
      if (Array.isArray(list)) callback(list as DownloadView[])
    }
    ipcRenderer.on('downloads:changed', listener)
    return () => ipcRenderer.removeListener('downloads:changed', listener)
  },
  cancelDownload: (id: string) => ipcRenderer.send('downloads:cancel', String(id)),
  retryDownload: (id: string) => ipcRenderer.send('downloads:retry', String(id)),
  /** 在文件夹里选中下好的文件 */
  showDownload: (id: string) => ipcRenderer.send('downloads:show', String(id)),
  /** 清空记录，文件留着，正在下的留着 */
  clearDownloads: () => ipcRenderer.send('downloads:clear'),
  openDownloadsFolder: () => ipcRenderer.send('downloads:folder'),
  /** 0.11.0 起：/open/… 的链接开成自己的窗口（ADR-0043），以前会交给系统浏览器 */
  fileWindows: true,
})

/** 和 downloadBook.ts 的一样（preload 不能引用别的文件） */
interface DownloadView {
  id: string
  url: string
  name: string
  size: number
  received: number
  state: 'active' | 'done' | 'failed'
  at: number
  missing: boolean
}

interface SnipShortcutState {
  shortcut: string
  registered: boolean
  options: string[]
}
