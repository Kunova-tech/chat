import { useSyncExternalStore } from 'react'
import { readStored, writeStored } from './storage'

/**
 * 「外观」设置：字号、紧凑列表、毛玻璃、减少动画。只存在这台设备上（不同设备屏幕不一样，各调各的），
 * 写在 <html> 的 data-* 上，样式在 styles/appearance.css
 */
export type FontSize = 'normal' | 'large' | 'xlarge'
export type Appearance = { font: FontSize; compact: boolean; glass: boolean; reduceMotion: boolean }

const KEY = 'appearance'
const DEFAULT: Appearance = { font: 'normal', compact: false, glass: true, reduceMotion: false }
const listeners = new Set<() => void>()

function read(): Appearance {
  try {
    const raw = JSON.parse(readStored(KEY) ?? '{}') as Partial<Appearance>
    return {
      font: raw.font === 'large' || raw.font === 'xlarge' ? raw.font : 'normal',
      compact: raw.compact === true,
      glass: raw.glass !== false,
      reduceMotion: raw.reduceMotion === true,
    }
  } catch {
    return DEFAULT
  }
}

let current = read()

function render() {
  const html = document.documentElement
  html.dataset.font = current.font
  html.toggleAttribute('data-compact', current.compact)
  html.toggleAttribute('data-no-glass', !current.glass)
  html.toggleAttribute('data-reduce-motion', current.reduceMotion)
  for (const listener of listeners) listener()
}

export function setAppearance(change: Partial<Appearance>) {
  current = { ...current, ...change }
  writeStored(KEY, JSON.stringify(current))
  render()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useAppearance = () => useSyncExternalStore(subscribe, () => current)

render()
