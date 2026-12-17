import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const appReady = vi.fn(() => Promise.resolve())
vi.mock('./bridge', () => ({ native: { appReady: () => appReady() } }))

describe('markAppReady', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetModules()
    appReady.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it('tells the shell once, after the first screen is painted', async () => {
    const { markAppReady } = await import('./appReady')
    markAppReady()
    markAppReady()
    expect(appReady).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(100)
    expect(appReady).toHaveBeenCalledTimes(1)
  })

  it('an older shell without the method is left alone', async () => {
    vi.doMock('./bridge', () => ({ native: {} }))
    const { markAppReady } = await import('./appReady')
    expect(() => markAppReady()).not.toThrow()
    await vi.advanceTimersByTimeAsync(100)
    expect(appReady).not.toHaveBeenCalled()
  })
})
