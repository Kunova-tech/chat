import { useSyncExternalStore } from 'react'
import type { Theme } from '../api/types'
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

function render() {
  document.documentElement.dataset.theme = resolveTheme(chosen)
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
