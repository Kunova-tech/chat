import { useSyncExternalStore } from 'react'
import type { Theme } from '../api/types'
import { native } from '../native/bridge'
import { readStored, writeStored } from './storage'

// 默认深色（和设计稿一致）。用户的选择存在本机，登录后也保存到账号，换设备还在。
const KEY = 'theme'

export type Resolved = 'dark' | 'light'

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null
const listeners = new Set<() => void>()
let chosen: Theme = 'dark'

export function storedTheme(): Theme | null {
  const value = readStored(KEY)
  return value === 'dark' || value === 'light' || value === 'system' ? value : null
}

export function resolveTheme(theme: Theme | null | undefined): Resolved {
  if (theme === 'system') return media?.matches ? 'light' : 'dark'
  return theme === 'light' ? 'light' : 'dark'
}

/** 手机浏览器顶部状态栏、装到主屏幕后的标题栏颜色：和页面底色一样（tokens.css 的 --night） */
const THEME_COLOR: Record<Resolved, string> = { dark: '#0c1628', light: '#f4f5fa' }

/**
 * iPhone 的 Safari 只改 content 常常不重画状态栏（夜间切日间、日间切夜间后，顶上还是原来的颜色），
 * 换成一个新的 <meta> 它才重新读
 */
function setThemeColor(color: string) {
  const old = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (old?.content === color) return
  const meta = document.createElement('meta')
  meta.name = 'theme-color'
  meta.content = color
  if (old) old.replaceWith(meta)
  else document.head.append(meta)
}

function render() {
  const resolved = resolveTheme(chosen)
  document.documentElement.dataset.theme = resolved
  setThemeColor(THEME_COLOR[resolved])
  // 安卓 App：状态栏和底部手势条跟着变
  native?.setTheme({ theme: resolved }).catch(() => undefined)
  for (const listener of listeners) listener()
}

export function applyTheme(theme: Theme) {
  chosen = theme
  writeStored(KEY, theme)
  render()
}

/** 选「跟随系统」时，系统切换深浅色页面跟着变 */
media?.addEventListener('change', () => {
  if (chosen === 'system') render()
})

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 用户选的（可能是跟随系统） */
export const useChosenTheme = () => useSyncExternalStore(subscribe, () => chosen)
/** 现在实际显示的深浅色 */
export const useResolvedTheme = () => useSyncExternalStore(subscribe, () => resolveTheme(chosen))

applyTheme(storedTheme() ?? 'dark')
