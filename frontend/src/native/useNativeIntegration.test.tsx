import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge } from './bridge'

const shell: { current: Partial<ChatNativeBridge> | undefined } = { current: undefined }
vi.mock('./bridge', () => ({
  get native() {
    return shell.current
  },
}))
vi.mock('./nativePush', () => ({ registerNativePush: async () => null, saveToken: async () => undefined }))
const clearShared = vi.fn()
vi.mock('./sharedItems', () => ({ clearShared: () => clearShared() }))
const navigate = vi.fn()
vi.mock('react-router', async (original) => ({ ...(await original<typeof import('react-router')>()), useNavigate: () => navigate }))

vi.mock('../api/calls', () => ({ startCall: vi.fn(), joinCall: vi.fn(), declineCall: vi.fn(), leaveCall: vi.fn() }))

const { useNativeIntegration, isSitePath } = await import('./useNativeIntegration')
const { joinCall, declineCall } = await import('../api/calls')
const { useCallStore } = await import('../calls/callStore')
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>

/** 假外壳：addListener 直接返回 { remove }（真机上 Capacitor 就是这样，不是 Promise） */
function fakeShell() {
  const listeners: Record<string, ((e: never) => void)[]> = {}
  const remove = vi.fn()
  const bridge: Partial<ChatNativeBridge> = {
    getPushToken: async () => ({ provider: 'none', reason: 'no-services' }),
    addListener: ((event: string, cb: (e: never) => void) => {
      ;(listeners[event] ??= []).push(cb)
      return { remove }
    }) as unknown as ChatNativeBridge['addListener'],
  }
  return { bridge, listeners, remove }
}

afterEach(() => {
  shell.current = undefined
  navigate.mockReset()
  vi.mocked(joinCall).mockReset()
  vi.mocked(declineCall).mockReset()
  useCallStore.setState({ incoming: null, current: null, accepting: null })
})

describe('useNativeIntegration', () => {
  it('点了通知：跳到站内路径，站外地址不理', () => {
    const fake = fakeShell()
    shell.current = fake.bridge
    renderHook(() => useNativeIntegration(), { wrapper })
    for (const cb of fake.listeners.navigate) cb({ url: '/chat/c/1' } as never)
    for (const cb of fake.listeners.navigate) cb({ url: '//evil.example' } as never)
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/chat/c/1')
  })

  it('页面重新挂载（开发时 React 会挂两次）：跳转只监听一次，不会在中途丢掉外壳存着的那次', () => {
    const fake = fakeShell()
    shell.current = fake.bridge
    const first = renderHook(() => useNativeIntegration(), { wrapper })
    // 外壳把冷启动时存着的地址交给第一个监听者，这时页面可能正在卸载
    first.unmount()
    for (const cb of fake.listeners.navigate) cb({ url: '/profile' } as never)
    expect(navigate).not.toHaveBeenCalled()
    renderHook(() => useNativeIntegration(), { wrapper })
    expect(fake.listeners.navigate).toHaveLength(1)
    expect(navigate).toHaveBeenCalledWith('/profile')
  })

  it('外壳的 addListener 不是 Promise 时，卸载也不出错', async () => {
    const fake = fakeShell()
    shell.current = fake.bridge
    const { unmount } = renderHook(() => useNativeIntegration(), { wrapper })
    expect(() => unmount()).not.toThrow()
    await vi.waitFor(() => expect(fake.remove).toHaveBeenCalledTimes(1))
  })

  it('又分享进来一次：先忘掉上次没发的，分享页重新向外壳要', () => {
    const fake = fakeShell()
    shell.current = fake.bridge
    renderHook(() => useNativeIntegration(), { wrapper })
    clearShared.mockClear()
    for (const cb of fake.listeners.navigate) cb({ url: '/share' } as never)
    expect(clearShared).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/share')
  })

  it('在系统来电界面点了接听：接这个通话，事件来两次也只 join 一次', async () => {
    const fake = fakeShell()
    shell.current = fake.bridge
    vi.mocked(joinCall).mockResolvedValue({ callId: 'k1', conversationId: 'c1', kind: 'voice', livekitUrl: 'ws://x', token: 't' })
    renderHook(() => useNativeIntegration(), { wrapper })
    expect(fake.listeners.call).toHaveLength(1)
    for (const cb of fake.listeners.call) cb({ action: 'accept', callId: 'k1', conversationId: 'c1' } as never)
    for (const cb of fake.listeners.call) cb({ action: 'accept', callId: 'k1', conversationId: 'c1' } as never)
    await vi.waitFor(() => expect(useCallStore.getState().current?.joinInfo.callId).toBe('k1'))
    expect(joinCall).toHaveBeenCalledTimes(1)
    expect(joinCall).toHaveBeenCalledWith('k1')
  })

  it('在系统界面点了拒绝：外壳已经告诉后端，网页只停止响铃', () => {
    const fake = fakeShell()
    shell.current = fake.bridge
    renderHook(() => useNativeIntegration(), { wrapper })
    useCallStore.getState().ring({ callId: 'k2', conversationId: 'c1', kind: 'voice', callerId: 'u2' })
    for (const cb of fake.listeners.call) cb({ action: 'decline', callId: 'k2', conversationId: 'c1' } as never)
    expect(useCallStore.getState().incoming).toBeNull()
    expect(declineCall).not.toHaveBeenCalled()
  })

  it('开发版的模拟来电（debug-）不接', () => {
    const fake = fakeShell()
    shell.current = fake.bridge
    renderHook(() => useNativeIntegration(), { wrapper })
    for (const cb of fake.listeners.call) cb({ action: 'accept', callId: 'debug-1', conversationId: 'debug' } as never)
    expect(joinCall).not.toHaveBeenCalled()
  })

  it('只认站内路径', () => {
    expect(isSitePath('/t/1/c/2')).toBe(true)
    expect(isSitePath('//evil.example')).toBe(false)
    expect(isSitePath('https://evil.example')).toBe(false)
    expect(isSitePath('/\\evil.example')).toBe(false)
  })
})
