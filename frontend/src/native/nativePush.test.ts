import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge } from './bridge'

// bridge.ts 在加载时就决定了 native 是什么：这里换成可以改的假外壳
const shell: { current: Partial<ChatNativeBridge> | undefined } = { current: undefined }
vi.mock('./bridge', () => ({
  get native() {
    return shell.current
  },
  get isNativeApp() {
    return shell.current !== undefined
  },
}))

const { registerNativePush, unregisterNativePush } = await import('./nativePush')

const calls: { url: string; body: unknown }[] = []
let failRemove = false

beforeEach(async () => {
  localStorage.clear()
  calls.length = 0
  failRemove = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString()
      if (url === '/api/auth/csrf') return new Response(null, { status: 204 })
      calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : undefined })
      if (failRemove && url.endsWith('/remove')) return new Response(null, { status: 500 })
      return new Response(null, { status: 204 })
    }),
  )
  // 上一个测试没删成的 token 还记着：先删掉
  await unregisterNativePush()
  calls.length = 0
})

afterEach(() => {
  shell.current = undefined
  vi.unstubAllGlobals()
})

const app = (token: Awaited<ReturnType<NonNullable<ChatNativeBridge['getPushToken']>>>) => ({
  getInfo: async () => ({ version: '0.1.0', versionCode: 100, platform: 'android' as const, pushProvider: 'fcm' as const, dev: false }),
  getPushToken: async () => token,
})

describe('registerNativePush', () => {
  it('浏览器里什么也不做', async () => {
    expect(await registerNativePush()).toBeNull()
    expect(calls).toEqual([])
  })

  it('旧外壳没有 getPushToken：什么也不做', async () => {
    shell.current = { getInfo: app({ provider: 'none', reason: 'no-services' }).getInfo }
    expect(await registerNativePush()).toBeNull()
    expect(calls).toEqual([])
  })

  it('拿到 token：登记到后端，带上外壳版本', async () => {
    shell.current = app({ provider: 'fcm', token: 'tok-1' })
    expect(await registerNativePush()).toEqual({ provider: 'fcm' })
    expect(calls).toEqual([
      { url: '/api/notifications/devices', body: { provider: 'fcm', token: 'tok-1', appVersion: '0.1.0' } },
    ])
  })

  it('收不到推送：不登记，返回原因', async () => {
    shell.current = app({ provider: 'none', reason: 'denied' })
    expect(await registerNativePush()).toEqual({ provider: 'none', reason: 'denied' })
    expect(calls).toEqual([])
  })
})

describe('unregisterNativePush', () => {
  it('退出前删掉这台手机登记过的 token；删失败也不挡退出', async () => {
    shell.current = app({ provider: 'hms', token: 'tok-2' })
    await registerNativePush()
    calls.length = 0
    failRemove = true
    await expect(unregisterNativePush()).resolves.toBeUndefined()
    expect(calls).toEqual([{ url: '/api/notifications/devices/remove', body: { token: 'tok-2' } }])
  })

  it('没登记过：不调后端', async () => {
    await unregisterNativePush()
    expect(calls).toEqual([])
  })

  it('没删成（断网）：下次再退时接着删，重开 App 也记得；删成了就不再删', async () => {
    shell.current = app({ provider: 'fcm', token: 'tok-3' })
    await registerNativePush()
    failRemove = true
    await unregisterNativePush()
    expect(localStorage.getItem('chat:native-push-token')).toBe('tok-3')
    calls.length = 0
    failRemove = false
    await unregisterNativePush()
    await unregisterNativePush()
    expect(calls).toEqual([{ url: '/api/notifications/devices/remove', body: { token: 'tok-3' } }])
    expect(localStorage.getItem('chat:native-push-token')).toBeNull()
  })
})
