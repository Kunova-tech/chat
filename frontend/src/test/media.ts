import { vi } from 'vitest'

/**
 * jsdom 没有 matchMedia。模拟屏幕宽度：mobile 为真时所有「max-width」查询都成立（手机外框），否则都不成立。
 * mouse 是用鼠标的电脑（和 mobile 一起给就是窗口拉窄了的电脑）。setMobile 改宽度并通知已经在听的组件（模拟转屏、拉窄窗口）
 */
export function stubViewport(mobile: boolean, { mouse = false } = {}) {
  let current = mobile
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('max-width') ? current : mouse && query.includes('pointer: fine')
    },
    media: query,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  }))
  return {
    setMobile(next: boolean) {
      current = next
      listeners.forEach((fn) => fn())
    },
  }
}
