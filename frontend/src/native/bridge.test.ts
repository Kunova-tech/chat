import { describe, expect, it } from 'vitest'
import { findNative } from './bridge'

const plugin = { getInfo: async () => ({}) }

describe('findNative', () => {
  it('浏览器里没有 Capacitor：undefined', () => {
    expect(findNative({})).toBeUndefined()
  })

  it('在 App 里：返回 ChatShell 插件', () => {
    const win = { Capacitor: { isNativePlatform: () => true, Plugins: { ChatShell: plugin } } }
    expect(findNative(win)).toBe(plugin)
  })

  it('Capacitor 在但不是原生平台，或者没有 ChatShell：undefined', () => {
    expect(findNative({ Capacitor: { isNativePlatform: () => false, Plugins: { ChatShell: plugin } } })).toBeUndefined()
    expect(findNative({ Capacitor: { isNativePlatform: () => true, Plugins: {} } })).toBeUndefined()
  })

  it('isNativePlatform 不是函数时不抛错', () => {
    expect(findNative({ Capacitor: { Plugins: { ChatShell: plugin } } })).toBeUndefined()
  })
})
