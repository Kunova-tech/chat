import { useSyncExternalStore } from 'react'
import { readStored, writeStored } from '../lib/storage'

// 最左边的竖栏收起来没有（和 Teams 一样，左上角的按钮切换），记在本机。
// 网页版按钮画在竖栏最上面；桌面版画在标题栏左上角（标题栏在 AppShell 外面），两边都用这里的状态

const KEY = 'chat.railCollapsed'
const listeners = new Set<() => void>()
let collapsed = readStored(KEY) === '1'
// 标题栏要不要画按钮：只有进了电脑版外框（AppShell，不是手机外框、不是登录页）才画
let inShell = false

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const notify = () => listeners.forEach((l) => l())

export function useRailCollapsed(): boolean {
  return useSyncExternalStore(subscribe, () => collapsed)
}

export function useRailInShell(): boolean {
  return useSyncExternalStore(subscribe, () => inShell)
}

export function toggleRail() {
  collapsed = !collapsed
  writeStored(KEY, collapsed ? '1' : '0')
  notify()
}

export function setRailInShell(value: boolean) {
  inShell = value
  notify()
}

/** 测试之间回到展开（localStorage 清了，这里的值也跟着回到默认） */
export function resetRailForTests() {
  collapsed = readStored(KEY) === '1'
  inShell = false
}
