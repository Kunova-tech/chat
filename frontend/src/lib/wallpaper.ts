import { useSyncExternalStore } from 'react'
import { readStored, writeStored } from './storage'

/**
 * 聊天背景（设置 → 外观）：消息后面铺的图案，六套，或者不要图案。每人自己选，只有自己看得到。
 * 跟着账号走（Me.wallpaper），本机也记一份，打开时不用等账号。样子在 styles/wallpaper.css，图案由 scripts/make-wallpapers.mjs 画
 */
export const WALLPAPERS = ['doodle', 'life', 'leaf', 'stars', 'waves', 'hive', 'none'] as const
export type Wallpaper = (typeof WALLPAPERS)[number]

/** 没选过的人用这一套 */
export const DEFAULT_WALLPAPER: Wallpaper = 'doodle'

const KEY = 'wallpaper'
const listeners = new Set<() => void>()

/** 不认识的（以后加的、老服务器没有的）当成没选过 */
const known = (value: unknown): Wallpaper => (WALLPAPERS as readonly unknown[]).includes(value) ? (value as Wallpaper) : DEFAULT_WALLPAPER

let chosen = known(readStored(KEY))

export function applyWallpaper(value: string | null | undefined) {
  const next = known(value)
  if (next === chosen) return
  chosen = next
  writeStored(KEY, next)
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useWallpaper = () => useSyncExternalStore(subscribe, () => chosen)

/** 铺这套背景要挂的类；不要图案就没有 */
export const wallpaperClass = (value: Wallpaper) => (value === 'none' ? '' : ` wallpaper is-${value}`)
