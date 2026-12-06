import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatNativeBridge, NativeInfo } from './bridge'

const shell = vi.hoisted(() => ({ current: undefined as Partial<ChatNativeBridge> | undefined }))
vi.mock('./bridge', () => ({
  get native() {
    return shell.current
  },
}))

const { DebugCallButton } = await import('./DebugCallButton')

const info = (dev: boolean): NativeInfo => ({ version: '0.1.0', versionCode: 100, platform: 'android', pushProvider: 'none', dev })

afterEach(() => {
  shell.current = undefined
})

describe('模拟来电（开发版）', () => {
  it('浏览器里不显示', () => {
    const { container } = render(<DebugCallButton />)
    expect(container).toBeEmptyDOMElement()
  })

  it('正式版 App 里不显示', async () => {
    shell.current = { getInfo: async () => info(false), debugIncomingCall: vi.fn() }
    const { container } = render(<DebugCallButton />)
    await new Promise((r) => setTimeout(r, 0))
    expect(container).toBeEmptyDOMElement()
  })

  it('开发版里：点了 5 秒后来一个模拟来电', async () => {
    const debugIncomingCall = vi.fn(async () => undefined)
    shell.current = { getInfo: async () => info(true), debugIncomingCall }
    render(<DebugCallButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'Simulate an incoming call' }))
    expect(debugIncomingCall).toHaveBeenCalledWith({ callerName: 'Test caller', delaySeconds: 5 })
    expect(await screen.findByText(/in 5 seconds/)).toBeInTheDocument()
  })
})
