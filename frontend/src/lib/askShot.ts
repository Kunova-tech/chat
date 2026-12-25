import { useSyncExternalStore } from 'react'
import { readStored, writeStored } from './storage'

/**
 * 设置 → 外观「截图后问我要不要发」：默认开，只存在这台设备上（手机和电脑各设各的）。
 * 关掉就不听剪贴板、不看相册（chat/useShotSuggestions.ts）
 */
const KEY = 'chat:ask-shot'
const listeners = new Set<() => void>()
let current = readStored(KEY) !== 'off'

const change = (on: boolean) => {
  current = on
  for (const listener of listeners) listener()
}

export function setAskShot(on: boolean) {
  writeStored(KEY, on ? 'on' : 'off')
  change(on)
}

// 在另一个标签页里改的：这一页也马上跟着停、跟着开
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === null) change(readStored(KEY) !== 'off')
  })
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useAskShot = () => useSyncExternalStore(subscribe, () => current)
