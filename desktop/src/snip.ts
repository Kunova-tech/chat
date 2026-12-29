// 截图（全局快捷键 → 冻结整屏 → 框选）用到的纯函数，方便单元测试。

/** 截图快捷键能选的几种；off 是不要全局快捷键（还能点输入框旁的剪刀） */
export const SNIP_SHORTCUTS = ['Alt+A', 'Ctrl+Alt+A', 'Ctrl+Shift+A', 'Alt+Shift+A'] as const
/**
 * Mac 上能选的（ADR-0034）：默认也是 Alt+A，就是 ⌥A，和 Windows 一样（用户定的）。⌥A 平时打出「å」，
 * 注册成全局快捷键后在别的程序里也变成截图；要打「å」的人可以换成 ⌃⌘A（Mac 版微信的）这些
 */
export const MAC_SNIP_SHORTCUTS = ['Alt+A', 'Ctrl+Cmd+A', 'Ctrl+Alt+A', 'Shift+Cmd+A'] as const
export type SnipShortcut = (typeof SNIP_SHORTCUTS)[number] | (typeof MAC_SNIP_SHORTCUTS)[number] | 'off'
export const DEFAULT_SNIP_SHORTCUT: SnipShortcut = 'Alt+A' // 和微信一样

export function snipShortcuts(mac: boolean): readonly Exclude<SnipShortcut, 'off'>[] {
  return mac ? MAC_SNIP_SHORTCUTS : SNIP_SHORTCUTS
}

/** 网页传来的、文件里读出来的设置：不认识的（包括另一种电脑上才有的）一律当默认值 */
export function parseSnipShortcut(value: unknown, mac = false): SnipShortcut {
  if (typeof value !== 'string') return DEFAULT_SNIP_SHORTCUT
  const v = value.trim()
  if (v === 'off') return 'off'
  return (snipShortcuts(mac) as readonly string[]).includes(v) ? (v as SnipShortcut) : DEFAULT_SNIP_SHORTCUT
}

/** Electron 的快捷键写法：Windows 上 Ctrl 就是 Control；Mac 上 Ctrl 是 ⌃（Control），Cmd 是 ⌘，Alt 是 ⌥ */
export function toAccelerator(shortcut: Exclude<SnipShortcut, 'off'>, mac = false): string {
  if (mac) return shortcut.replace('Ctrl', 'Control').replace('Cmd', 'Command')
  return shortcut.replace('Ctrl', 'CommandOrControl')
}

/** 菜单、通知里怎么写这个快捷键：Windows 照原样（Alt+A），Mac 用符号（⌥A、⌃⌘A），顺序照 Mac 的习惯 ⌃⌥⇧⌘ */
export function shortcutLabel(shortcut: string, mac: boolean): string {
  if (!mac || shortcut === 'off') return shortcut
  const keys = shortcut.split('+')
  const symbols: [string, string][] = [['Ctrl', '⌃'], ['Alt', '⌥'], ['Shift', '⇧'], ['Cmd', '⌘']]
  return symbols.filter(([name]) => keys.includes(name)).map(([, symbol]) => symbol).join('') + keys[keys.length - 1]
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

/**
 * chat：发到聊天；copy：「完成」，放进剪贴板（从输入框的剪刀开始的还会放进输入框）；save：存成文件；pin：钉在桌面；
 * ocr：提取文字；scroll：长截图（只要选区位置）
 */
export type SnipAction = 'chat' | 'copy' | 'save' | 'pin' | 'ocr' | 'scroll'
const SNIP_ACTIONS: readonly string[] = ['chat', 'copy', 'save', 'pin', 'ocr', 'scroll']

export function parseSnipAction(value: unknown): SnipAction | null {
  return typeof value === 'string' && SNIP_ACTIONS.includes(value) ? (value as SnipAction) : null
}

/** 页面交来的色值，只认 #RRGGBB */
export function parseHexColor(value: unknown): string | null {
  return typeof value === 'string' && /^#[0-9A-F]{6}$/.test(value) ? value : null
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** 窗口列表小程序（native/windows.cs）的输出：每行「句柄 左 上 右 下」，从最上面的窗口到最下面 */
export function parseWindowList(stdout: string): { handle: string; rect: Rect }[] {
  const list: { handle: string; rect: Rect }[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const parts = line.trim().split(' ')
    if (parts.length !== 5 || !/^\d+$/.test(parts[0])) continue
    const [left, top, right, bottom] = parts.slice(1).map(Number)
    if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) continue
    list.push({ handle: parts[0], rect: { x: left, y: top, width: right - left, height: bottom - top } })
  }
  return list.slice(0, 2000)
}

/**
 * 截图那块屏上的窗口，换成框选窗口里的坐标（相对这块屏左上角的 CSS 像素），超出屏幕的部分剪掉。
 * rects 已经从真实像素换成了 DIP；最后加上整块屏，鼠标停在桌面上时框住整个屏幕（和微信一样）
 */
export function windowsOnDisplay(rects: Rect[], display: Rect): Rect[] {
  const out: Rect[] = []
  for (const r of rects) {
    const x0 = Math.max(r.x, display.x)
    const y0 = Math.max(r.y, display.y)
    const x1 = Math.min(r.x + r.width, display.x + display.width)
    const y1 = Math.min(r.y + r.height, display.y + display.height)
    if (x1 - x0 < 8 || y1 - y0 < 8) continue
    out.push({ x: Math.round(x0 - display.x), y: Math.round(y0 - display.y), width: Math.round(x1 - x0), height: Math.round(y1 - y0) })
  }
  out.push({ x: 0, y: 0, width: display.width, height: display.height })
  return out
}

/** 「钉在桌面」：框选窗口传回的选区（CSS 像素），不对就不钉 */
export function parsePinRect(value: unknown, display: Rect): Rect | null {
  if (typeof value !== 'object' || value === null) return null
  const { x, y, width, height } = value as Record<string, unknown>
  if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  const r = { x: x as number, y: y as number, width: width as number, height: height as number }
  if (r.width < 1 || r.height < 1 || r.x < -1 || r.y < -1 || r.x + r.width > display.width + 1 || r.y + r.height > display.height + 1) return null
  return { x: Math.round(display.x + r.x), y: Math.round(display.y + r.y), width: Math.round(r.width), height: Math.round(r.height) }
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
