import type { Theme } from '../api/types'

// 默认深色（和设计稿一致）。用户切换后存在本机，登录时也同步到账号。
const KEY = 'theme'

export type Resolved = 'dark' | 'light'

export function storedTheme(): Resolved | null {
  const value = localStorage.getItem(KEY)
  return value === 'dark' || value === 'light' ? value : null
}

export function resolveTheme(theme: Theme | null | undefined): Resolved {
  return theme === 'light' ? 'light' : 'dark'
}

export function applyTheme(theme: Resolved) {
  document.documentElement.dataset.theme = theme
  localStorage.setItem(KEY, theme)
}

applyTheme(storedTheme() ?? 'dark')
