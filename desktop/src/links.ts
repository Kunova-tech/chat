// 纯函数放在这里，方便单元测试：哪些地址允许在窗口里打开，邀请链接怎么解析，网页传来的数据怎么检查。

/** 只有和网页版同源的地址才能在窗口里打开，其他一律交给系统浏览器。 */
export function isAppUrl(url: string, appUrl: string): boolean {
  try {
    return new URL(url).origin === new URL(appUrl).origin
  } catch {
    return false
  }
}

/** 开成自己的窗口的地址：单独打开的一个文件（/open/file/…、/open/chat/…，ADR-0043） */
export function isFileWindowUrl(url: string, appUrl: string): boolean {
  return isAppUrl(url, appUrl) && /^\/open\/(file|chat)\/[A-Za-z0-9/-]+$/.test(new URL(url).pathname)
}

interface Area {
  x: number
  y: number
  width: number
  height: number
}

/** 新窗口和原来的一样大，往右下错开一点，看得出多了一个；放不下就从屏幕左上角重新排 */
export function nextWindowBounds(from: Area, screen: Area): Area {
  const step = 32
  const width = Math.min(from.width, screen.width)
  const height = Math.min(from.height, screen.height)
  const x = from.x + step
  const y = from.y + step
  const fits = x >= screen.x && y >= screen.y && x + width <= screen.x + screen.width && y + height <= screen.y + screen.height
  return fits ? { x, y, width, height } : { x: screen.x, y: screen.y, width, height }
}

/** 只允许用系统浏览器打开 http / https 链接，防止 file:、javascript: 之类被滥用。 */
export function isSafeExternalUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * chatapp://invite/<token> → 网页版的邀请页地址。
 * 令牌只允许字母、数字、- 和 _，其他格式一律忽略。
 */
export function inviteUrlFromDeepLink(deepLink: string, appUrl: string): string | null {
  const match = /^chatapp:\/\/invite\/([A-Za-z0-9_-]{16,128})\/?$/.exec(deepLink)
  if (!match) return null
  return new URL(`/invite/${match[1]}`, appUrl).toString()
}

/** 未读数要是 0 到 9999 的整数，否则当作 0。 */
export function sanitizeCount(value: unknown): number {
  return Number.isInteger(value) && (value as number) >= 0 ? Math.min(value as number, 9999) : 0
}

/**
 * 点通知后跳去的页面：只接受站内路径（/t/…/c/…），不接受 //别的网站、协议、反斜杠和控制字符。
 * 不合格的返回 null，只打开窗口不跳转。
 */
export function safeAppPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 300) return null
  return /^\/(?![/\\])[A-Za-z0-9/_\-.?=&%]*$/.test(value) ? value : null
}

/** 任务栏上的未读角标图片：网页里画好的小 PNG。只收 data:image/png，最多 20 KB */
export function isBadgeDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 20_000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value)
}

/** 系统通知的图标：网页拿到的发消息人的头像照片。只收 data:image/jpeg，最多 200 000 个字符 */
export function isNoticeIconDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value)
}

/**
 * 网页版的地址：环境变量 CHAT_APP_URL 优先（测试、staging 用），其次是打包时写进 package.json 的 chatAppUrl，
 * 开发时是本机的 Vite。只接受 http(s)，正式版必须是 https。
 */
export function resolveAppUrl(env: string | undefined, configured: string | undefined, packaged: boolean): string {
  for (const candidate of [env, configured]) {
    if (!candidate) continue
    try {
      const url = new URL(candidate)
      if (url.protocol === 'https:' || (url.protocol === 'http:' && !packaged)) return url.origin
    } catch {
      // 写错了就看下一个
    }
  }
  return 'http://localhost:5173'
}

/** 托盘提示和窗口标题旁的未读说明 */
export function unreadLabel(count: number, zh: boolean): string {
  if (count <= 0) return 'Chat'
  return zh ? `Chat：${count} 条未读` : `Chat: ${count} unread`
}

/**
 * 窗口右上角系统按钮（最小化、最大化、关闭）的颜色。0.1.17 起底色透明：按钮直接浮在网页画的背景上（新版的紫光正好在右上角），
 * 只有鼠标移上去才有底色。符号颜色按网页的深浅色；网页只能说用深色还是浅色，不能传颜色进来，不认识的值按深色。
 */
export function titleBarColors(theme: unknown): { color: string; symbolColor: string; height: number } {
  return theme === 'light'
    ? { color: 'rgba(0,0,0,0)', symbolColor: '#141a2e', height: TITLE_BAR_HEIGHT - 1 }
    : { color: 'rgba(0,0,0,0)', symbolColor: '#f5f7fa', height: TITLE_BAR_HEIGHT - 1 }
}

/** 顶部标题栏的高度，网页里的 .titlebar 也是这个高度。系统按钮矮 1px，露出网页画的底线，不然线到按钮下面就断了 */
export const TITLE_BAR_HEIGHT = 40

/** 网页能用的系统权限：剪贴板写入、全屏，还有通话要的麦克风、摄像头（media）和共享屏幕（display-capture）。只限自己的网页 */
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen', 'media', 'display-capture'])

export function isPermissionAllowed(permission: string, url: string, appUrl: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission) && isAppUrl(url, appUrl)
}
