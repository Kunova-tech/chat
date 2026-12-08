// 截图（全局快捷键 → 冻结整屏 → 框选）用到的纯函数，方便单元测试。

/** 截图快捷键能选的几种；off 是不要全局快捷键（还能点输入框旁的剪刀） */
export const SNIP_SHORTCUTS = ['Alt+A', 'Ctrl+Alt+A', 'Ctrl+Shift+A', 'Alt+Shift+A'] as const
export type SnipShortcut = (typeof SNIP_SHORTCUTS)[number] | 'off'
export const DEFAULT_SNIP_SHORTCUT: SnipShortcut = 'Alt+A' // 和微信一样

/** 网页传来的、文件里读出来的设置：不认识的一律当默认值 */
export function parseSnipShortcut(value: unknown): SnipShortcut {
  if (typeof value !== 'string') return DEFAULT_SNIP_SHORTCUT
  const v = value.trim()
  if (v === 'off') return 'off'
  return (SNIP_SHORTCUTS as readonly string[]).includes(v) ? (v as SnipShortcut) : DEFAULT_SNIP_SHORTCUT
}

/** Electron 的快捷键写法（Ctrl 在 Windows 上就是 Control） */
export function toAccelerator(shortcut: Exclude<SnipShortcut, 'off'>): string {
  return shortcut.replace('Ctrl', 'CommandOrControl')
}

interface DisplayLike {
  id: number
  size: { width: number; height: number }
  scaleFactor: number
}

/** 截某块屏要的原始像素大小（缩放 150% 的 1920×1080 是 2880×1620） */
export function capturePixels(display: DisplayLike): { width: number; height: number } {
  return {
    width: Math.round(display.size.width * display.scaleFactor),
    height: Math.round(display.size.height * display.scaleFactor),
  }
}

/**
 * desktopCapturer 给的屏幕里，哪一个是鼠标所在的那块屏：按 display_id 对；
 * 有的电脑上 display_id 是空的，就按屏幕的顺序（index 是这块屏在 screen.getAllDisplays() 里的位置）
 */
export function sourceForDisplay<T extends { id: string; display_id: string }>(
  sources: T[],
  display: DisplayLike,
  index: number,
): T | null {
  const screens = sources.filter((s) => s.id.startsWith('screen:'))
  return screens.find((s) => s.display_id === String(display.id)) ?? screens[index] ?? (screens.length === 1 ? screens[0] : null)
}

/** 截图最大多少字节（和聊天附件一样 25 MB） */
export const MAX_SHOT_BYTES = 25 * 1024 * 1024
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** 框选窗口传回来的必须是 PNG，而且不能太大 */
export function isPngBytes(value: unknown): value is Uint8Array {
  if (!(value instanceof Uint8Array) || value.length < 16 || value.length > MAX_SHOT_BYTES) return false
  return PNG_SIGNATURE.every((byte, i) => value[i] === byte)
}

/** chat：发到聊天；copy：「完成」，放进剪贴板（从输入框的剪刀开始的还会放进输入框）；save：存成文件 */
export type SnipAction = 'chat' | 'copy' | 'save'

export function parseSnipAction(value: unknown): SnipAction | null {
  return value === 'chat' || value === 'copy' || value === 'save' ? value : null
}

export type SnipLang = 'zh-CN' | 'en'

/**
 * 框选窗口用什么语言：跟聊天室网页里选的语言（页面的 <html lang>），
 * 拿不到（窗口还没打开、在离线页）再看 Windows 的语言
 */
export function snipLang(pageLang: unknown, systemZh: boolean): SnipLang {
  if (typeof pageLang === 'string' && pageLang.trim()) return pageLang.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
  return systemZh ? 'zh-CN' : 'en'
}

/** 「保存」时默认的文件名：截图 2026-12-08 213045.png（文件名里不能有冒号） */
export function snipFileName(lang: SnipLang, now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return `${lang === 'zh-CN' ? '截图' : 'Screenshot'} ${stamp}.png`
}
