// 安卓返回键关完菜单、弹窗以后，页面往上走一级去哪。纯计算，方便测试（按键处理在 useAndroidBack.ts）
import { mobileScreen } from '../app/mobile/screens'

export type BackStep =
  /** 点页面自己的返回（标了 data-app-back 的那个，它最清楚回哪：话题回频道、从动态点开的回动态……） */
  | { kind: 'click' }
  | { kind: 'navigate'; to: string; replace: boolean }
  /** 浏览器历史后退一页 */
  | { kind: 'history' }
  /** 已经在最上一级：App 放到后台（不关掉） */
  | { kind: 'minimize' }

export interface BackPlace {
  pathname: string
  /** react-router 的 location.key：'default' 是直接打开的这一页（没有上一页） */
  key: string
  /** 手机外框（窄屏） */
  mobile: boolean
  /** 页面上有看得见的 data-app-back */
  hasPageBack: boolean
}

/** 不用登录的页面和登录后先要做完的页面：返回键直接放到后台 */
const OUTSIDE = ['/login', '/change-password', '/consent', '/set-password', '/reset-password']
/** 从登录页点进来的：有上一页就回去 */
const FROM_LOGIN = ['/forgot-password', '/privacy']
/** 手机底部的几个标签（除了「聊天」）：返回回「聊天」 */
const TABS = ['/activity', '/teams', '/calendar', '/more']

const is = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`)

export function decideBack({ pathname, key, mobile, hasPageBack }: BackPlace): BackStep {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  if (path === '/' || path === '/chat') return { kind: 'minimize' }
  if (OUTSIDE.some((base) => is(path, base))) return { kind: 'minimize' }
  if (FROM_LOGIN.some((base) => is(path, base))) return key === 'default' ? { kind: 'minimize' } : { kind: 'history' }
  if (TABS.includes(path)) return { kind: 'navigate', to: '/chat', replace: true }
  if (hasPageBack) return { kind: 'click' }
  if (!mobile) return key === 'default' ? { kind: 'minimize' } : { kind: 'history' }
  const up = parentOf(path)
  if (up) return { kind: 'navigate', to: up, replace: true }
  return key === 'default' ? { kind: 'navigate', to: '/chat', replace: true } : { kind: 'history' }
}

/** 手机上没有返回按钮可点时，按地址往上一级 */
function parentOf(path: string): string | null {
  let m = /^\/chat\/c\/([^/]+)\/info$/.exec(path)
  if (m) return `/chat/c/${m[1]}`
  if (/^\/chat\/c\/[^/]+$/.test(path)) return '/chat'
  if (/^\/activity\/(t\/[^/]+\/)?c\/[^/]+$/.test(path)) return '/activity'
  m = /^\/t\/([^/]+)\/c\/([^/]+)\/info$/.exec(path)
  if (m) return `/t/${m[1]}/c/${m[2]}`
  m = /^\/t\/([^/]+)\/c\/[^/]+$/.exec(path)
  if (m) return `/teams?open=${m[1]}`
  if (/^\/t\/[^/]+(\/[^/]+)?$/.test(path)) return '/teams'
  const screen = mobileScreen(path)
  return screen.kind === 'sub' ? screen.back : null
}
