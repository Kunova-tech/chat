import { useSyncExternalStore } from 'react'
import { readStored, writeStored } from './storage'

/**
 * 「外观」设置：字号、紧凑列表、毛玻璃、减少动画。只存在这台设备上（不同设备屏幕不一样，各调各的），
 * 写在 <html> 上（字号是 style 里的文字变量，其他是 data-*），样式在 styles/appearance.css
 */
export type Appearance = { font: number; compact: boolean; glass: boolean; reduceMotion: boolean }

/** 字号就是消息文字的像素大小（--text-md），拖动条从小到大 */
export const FONT_MIN = 13
export const FONT_MAX = 21
export const FONT_DEFAULT = 15

const KEY = 'appearance'
const DEFAULT: Appearance = { font: FONT_DEFAULT, compact: false, glass: true, reduceMotion: false }
const listeners = new Set<() => void>()

/** 以前存的是「标准 / 大 / 特大」，换成对应的号码 */
function toFont(raw: unknown): number {
  if (raw === 'large') return 17
  if (raw === 'xlarge') return 19
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return FONT_DEFAULT
  return Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(raw)))
}

function read(): Appearance {
  try {
    const raw = JSON.parse(readStored(KEY) ?? '{}') as Record<string, unknown>
    return {
      font: toFont(raw.font),
      compact: raw.compact === true,
      glass: raw.glass !== false,
      reduceMotion: raw.reduceMotion === true,
    }
  } catch {
    return DEFAULT
  }
}

let current = read()

/** 整套文字变量按同一个比例一起变（标准时用 tokens.css 里原来的值） */
const BASE = { '--text-xs': 12, '--text-sm': 13.5, '--text-md': 15, '--text-lg': 18 }

function renderFont(font: number) {
  const style = document.documentElement.style
  const scale = font / FONT_DEFAULT
  for (const [name, px] of Object.entries(BASE)) {
    if (font === FONT_DEFAULT) style.removeProperty(name)
    else style.setProperty(name, `${Math.round(px * scale * 2) / 2}px`)
  }
}

function render() {
  const html = document.documentElement
  renderFont(current.font)
  html.toggleAttribute('data-compact', current.compact)
  html.toggleAttribute('data-no-glass', !current.glass)
  html.toggleAttribute('data-reduce-motion', current.reduceMotion)
  for (const listener of listeners) listener()
}

export function setAppearance(change: Partial<Appearance>) {
  current = { ...current, ...change }
  if (change.font !== undefined) current.font = toFont(change.font)
  writeStored(KEY, JSON.stringify(current))
  render()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useAppearance = () => useSyncExternalStore(subscribe, () => current)

render()
