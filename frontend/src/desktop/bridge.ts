// 桌面版外壳提供的接口（desktop/src/preload.ts，两边一起改）。在浏览器里打开时为 undefined，调用前先判断。

export interface DesktopNotice {
  title: string
  body: string
  /** 点通知后跳去的站内路径 */
  url?: string
  /** @我 的消息：任务栏图标会闪 */
  mention?: boolean
  /** 通知图标：发消息的人的头像照片，data:image/jpeg;base64,…（notifyIcon.ts）。没有就用应用图标；旧外壳不认这个字段 */
  icon?: string
  /** 0.1.17 起：会话 id。同一个会话新的通知替换旧的，看过了用 clearNotices 收掉；旧外壳不认这个字段，照旧一条条弹 */
  key?: string
  /** 0.3.0 起：Windows 不响这一声（网页自己放提示音，或者提示音关了）；旧外壳不认这个字段 */
  silent?: boolean
}

export interface ChatDesktopBridge {
  /**
   * 有 Mac 版以后的外壳才有：外壳跑在哪种电脑上；之前的外壳没有，都是 Windows。Mac 版（ADR-0033）不给 setTitleBarTheme、
   * getStartInBackground，网页照旧外壳的样子做（普通顶栏、没有后台运行开关）。第一个 Mac 版连 startSnip 也没有（剪刀走共享屏幕），
   * 之后的有（ADR-0034），快捷键写成 Mac 的符号（snipShortcutLabel）
   */
  platform?: 'windows' | 'mac'
  /** Mac 版截图要的权限开了没有：屏幕录制（必须）、辅助功能（框浏览器里的网页）。Windows 和第一个 Mac 版没有 */
  getSnipPermissions?(): Promise<{ screen: boolean; accessibility: boolean } | null>
  /** Mac 版：打开系统设置里「屏幕录制」或「辅助功能」那一页 */
  openSnipPermission?(kind: 'screen' | 'accessibility'): void
  /** 任务栏角标和托盘提示里的未读数 */
  setUnreadCount(count: number): void
  notify(notice: DesktopNotice): void
  /** 0.1.17 起的外壳才有：这个会话看过了，收掉它在 Windows 通知中心里的通知（key 是会话 id，和 notify 时的 key 一样） */
  clearNotices?(key: string): void
  /** 0.2.0 起的外壳才有：打开 Windows 的通知设置（横幅、勿扰）。旧外壳没有，网页就只写出去哪里改 */
  openNotificationSettings?(): void
  /** 点了系统通知时外壳让网页跳转。返回取消监听的函数 */
  onNavigate(callback: (url: string) => void): () => void
  getAutostart(): Promise<boolean>
  setAutostart(enabled: boolean): Promise<boolean>
  /** 0.2.0 起的外壳才有：开机时在后台运行（只在托盘）。默认 false，开机打开窗口，像 Teams；旧外壳开机都只在托盘 */
  getStartInBackground?(): Promise<boolean>
  setStartInBackground?(background: boolean): Promise<boolean>
  /**
   * 0.7.0 起的 Windows 外壳才有：已经下载好、等重启的新版本；没有是 null。
   * 更早的外壳和 Mac 没有，网页自己查服务器上的清单、给下载链接（desktop/shellUpdate.ts）
   */
  getUpdate?(): Promise<{ version: string } | null>
  /** 同上：新版本下载好了。返回取消监听的函数 */
  onUpdateReady?(callback: (update: { version: string }) => void): () => void
  /** 同上：重启并装上新版本 */
  installUpdate?(): void
  /** 同上：外壳没人用时自己装新版本，装之前来问；返回 true 就先不装。没给过的话外壳一直不自己装 */
  setBusyCheck?(check: () => boolean): void
  getInfo(): Promise<{ version: string; packaged: boolean } | null>
  /**
   * 新版外壳才有：窗口没有 Windows 标题栏，网页自己画顶部一条，这里告诉外壳深浅色，给右上角的系统按钮配色。
   * 旧外壳没有这个方法，网页就不画标题栏
   */
  setTitleBarTheme?(theme: 'dark' | 'light'): void
  /** 0.1.17 起的外壳才有（true）：右上角的系统按钮底色透明，网页的标题栏可以透明 */
  titleBarClear?: boolean
  /** 0.3.0 起的外壳才有（true）：notify 能带 silent，来电通知也不出声；网页自己放提示音和铃声。旧外壳的通知由 Windows 响 */
  pageSounds?: boolean
  /** 新版外壳才有：来电时窗口不在前台，外壳弹系统通知、任务栏闪，点通知把窗口提到前台 */
  ringing?(info: { title: string; body: string }): void
  /** 新版外壳才有：不再响铃（接听、拒绝、对方挂断）时收掉通知和任务栏闪烁 */
  stopRinging?(): void
  /** 新版外壳才有：整台电脑没动键盘鼠标的秒数，以及是否锁屏 / 睡眠中。旧外壳没有，网页就只看自己页面里的动静 */
  getIdle?(): Promise<DesktopIdle | null>
  /** 新版外壳才有：盖一个冻住整屏画面的窗口框选截图（不弹选择共享内容的窗口）。旧外壳没有，网页就走浏览器的共享屏幕 */
  startSnip?(): void
  /**
   * 新版外壳才有：框选后点「发到聊天」，外壳把 PNG 交给网页。返回取消监听的函数。
   * 0.1.5 起框选窗口里能标注，info.annotated=true，直接放进输入框；0.1.4 不带 info，在截图编辑器里打开
   */
  onSnipShot?(callback: (png: Uint8Array, info?: { annotated?: boolean }) => void): () => void
  /** 新版外壳才有：截图的全局快捷键（off 是不用），registered=false 是被别的程序占了 */
  getSnipShortcut?(): Promise<SnipShortcutState | null>
  setSnipShortcut?(shortcut: string): Promise<SnipShortcutState | null>
  /**
   * 新版外壳才有（Windows、Mac 都有）：剪贴板里现在那张图（PNG），给「刚截的图，要发吗？」用（chat/useShotSuggestions.ts）。
   * 只有图片、没有文字和网页格式时才给，窗口不在前台、太大、读不了都是 null。旧外壳没有，网页就不问
   */
  readClipboardImage?(): Promise<Uint8Array | null>
  /**
   * 0.8.0 起的外壳才有（下面几个一起）：「下载」列表。owner 是登录的账号 id，下的东西记在这个人名下；
   * 返回这个人在这台电脑上下过的，新的在前。旧外壳没有，网页就不画下载按钮，文件卡片照旧
   */
  getDownloads?(owner: string): Promise<DesktopDownload[]>
  /** 列表变了（开始下、下了多少、下完、清空）。返回取消监听的函数 */
  onDownloads?(callback: (list: DesktopDownload[]) => void): () => void
  cancelDownload?(id: string): void
  retryDownload?(id: string): void
  /** 在文件夹里选中下好的文件 */
  showDownload?(id: string): void
  /** 清空记录，文件留着，正在下的留着 */
  clearDownloads?(): void
  openDownloadsFolder?(): void
  /** 0.11.0 起的外壳才有（true）：/open/… 的链接开成自己的窗口（ADR-0043）。旧外壳会交给系统浏览器，网页就不那样开 */
  fileWindows?: boolean
}

export interface DesktopDownload {
  id: string
  /** 站内地址（/api/files/…）；不是从服务器下的是空的，不能重试 */
  url: string
  name: string
  /** 一共多大，不知道（边打包边下的 zip）是 0 */
  size: number
  received: number
  state: 'active' | 'done' | 'failed'
  /** 开始下的时间（毫秒） */
  at: number
  /** 下完了，但文件已经被删掉、移走 */
  missing: boolean
}

export interface SnipShortcutState {
  shortcut: string
  registered: boolean
  options: string[]
}

export interface DesktopIdle {
  idleSeconds: number
  locked: boolean
}

declare global {
  interface Window {
    chatDesktop?: ChatDesktopBridge
  }
}

export const desktop: ChatDesktopBridge | undefined = typeof window !== 'undefined' ? window.chatDesktop : undefined
export const isDesktopApp = desktop !== undefined

/**
 * 截图快捷键怎么写给人看：Windows 照外壳给的（Alt+A），Mac 用符号（⌥A、⌃⌘A），顺序照 Mac 的习惯 ⌃⌥⇧⌘。
 * 和 desktop/src/snip.ts 的 shortcutLabel 一样
 */
export function snipShortcutLabel(shortcut: string, mac: boolean): string {
  if (!mac || shortcut === 'off') return shortcut
  const keys = shortcut.split('+')
  const symbols: [string, string][] = [
    ['Ctrl', '⌃'],
    ['Alt', '⌥'],
    ['Shift', '⇧'],
    ['Cmd', '⌘'],
  ]
  return symbols.filter(([name]) => keys.includes(name)).map(([, symbol]) => symbol).join('') + keys[keys.length - 1]
}
