import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.resetModules()
  vi.doUnmock('./bridge')
  delete (navigator as { vibrate?: unknown }).vibrate
})

const withVibrate = () => {
  const vibrate = vi.fn(() => true)
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate })
  return vibrate
}

describe('haptic', () => {
  it('in the Android App, asks the shell for system haptics instead of navigator.vibrate', async () => {
    const shellHaptic = vi.fn(() => Promise.resolve())
    vi.doMock('./bridge', () => ({ native: { haptic: shellHaptic } }))
    const vibrate = withVibrate()
    const { haptic } = await import('./haptic')
    haptic('ready')
    haptic('press')
    expect(shellHaptic).toHaveBeenNthCalledWith(1, { kind: 'ready' })
    expect(shellHaptic).toHaveBeenNthCalledWith(2, { kind: 'press' })
    expect(vibrate).not.toHaveBeenCalled()
  })

  it('in a browser or an old App shell, uses navigator.vibrate', async () => {
    vi.doMock('./bridge', () => ({ native: { getInfo: vi.fn() } }))
    const vibrate = withVibrate()
    const { haptic } = await import('./haptic')
    haptic('press')
    expect(vibrate).toHaveBeenCalledWith(15)
  })

  it('does nothing where there is no vibration', async () => {
    vi.doMock('./bridge', () => ({ native: undefined }))
    const { haptic } = await import('./haptic')
    expect(() => haptic('ready')).not.toThrow()
  })
})
