import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatDesktopBridge, DesktopIdle } from '../desktop/bridge'
import { AWAY_AFTER_MS, AWAY_POLL_MS, IDLE_POLL_MS, watchActivity } from './activity'

let hidden = false

function setHidden(value: boolean) {
  hidden = value
  document.dispatchEvent(new Event('visibilitychange'))
}

/** 只有 getIdle 的假桌面外壳，其余方法测试里用不到 */
function bridgeWith(getIdle: () => Promise<DesktopIdle | null>) {
  return { getIdle: vi.fn(getIdle) } as unknown as ChatDesktopBridge & { getIdle: ReturnType<typeof vi.fn> }
}

describe('watchActivity', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    hidden = false
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('web rules (no desktop idle API)', () => {
    it('becomes away after 3 minutes without input, and active again on the first input', () => {
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined })
      expect(changes).toEqual([])

      vi.advanceTimersByTime(AWAY_AFTER_MS - 1000)
      expect(changes).toEqual([])
      vi.advanceTimersByTime(1000)
      expect(changes).toEqual([true])

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
      expect(changes).toEqual([true, false])
      stop()
    })

    it('input pushes the deadline back', () => {
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined })
      vi.advanceTimersByTime(AWAY_AFTER_MS - 10_000)
      window.dispatchEvent(new Event('pointerdown'))
      vi.advanceTimersByTime(AWAY_AFTER_MS - 10_000)
      expect(changes).toEqual([])
      vi.advanceTimersByTime(10_000)
      expect(changes).toEqual([true])
      window.dispatchEvent(new Event('touchstart'))
      expect(changes).toEqual([true, false])
      stop()
    })

    it('a hidden page is away at once; coming back is active at once', () => {
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined })
      setHidden(true)
      expect(changes).toEqual([true])
      // 隐藏期间时间到了也不重复报
      vi.advanceTimersByTime(AWAY_AFTER_MS * 2)
      expect(changes).toEqual([true])
      setHidden(false)
      expect(changes).toEqual([true, false])
      stop()
    })

    it('starting on a hidden page reports away right away', () => {
      hidden = true
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined })
      expect(changes).toEqual([true])
      stop()
    })

    it('stop removes listeners and timers', () => {
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined })
      stop()
      vi.advanceTimersByTime(AWAY_AFTER_MS * 2)
      setHidden(true)
      window.dispatchEvent(new Event('pointerdown'))
      expect(changes).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  describe('desktop rules (shell gives system idle time)', () => {
    it('asks at start and every 30 s; system idle 3 min is away; page visibility does not matter', async () => {
      let idle: DesktopIdle = { idleSeconds: 10, locked: false }
      const bridge = bridgeWith(async () => idle)
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge })
      await vi.advanceTimersByTimeAsync(0)
      expect(bridge.getIdle).toHaveBeenCalledTimes(1)

      // 在用别的软件：页面藏起来了，但系统才空闲 10 秒 → 不算离开
      setHidden(true)
      await vi.advanceTimersByTimeAsync(AWAY_AFTER_MS * 2)
      expect(changes).toEqual([])

      idle = { idleSeconds: AWAY_AFTER_MS / 1000, locked: false }
      await vi.advanceTimersByTimeAsync(IDLE_POLL_MS)
      expect(changes).toEqual([true])
      expect(bridge.getIdle.mock.calls.length).toBeGreaterThanOrEqual(2)

      idle = { idleSeconds: 1, locked: false }
      await vi.advanceTimersByTimeAsync(IDLE_POLL_MS)
      expect(changes).toEqual([true, false])
      stop()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('locked screen is away; locked with tiny idle counts as active (missed unlock event)', async () => {
      let idle: DesktopIdle = { idleSeconds: 20, locked: true }
      const bridge = bridgeWith(async () => idle)
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge })
      await vi.advanceTimersByTimeAsync(0)
      expect(changes).toEqual([true])

      idle = { idleSeconds: 3, locked: true }
      await vi.advanceTimersByTimeAsync(IDLE_POLL_MS)
      expect(changes).toEqual([true, false])
      stop()
    })

    it('while away it asks every 5 s, so coming back in another app turns active within ~5 s; then back to 30 s', async () => {
      let idle: DesktopIdle = { idleSeconds: 600, locked: false }
      const bridge = bridgeWith(async () => idle)
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge })
      await vi.advanceTimersByTimeAsync(0)
      expect(changes).toEqual([true])

      // 人回来了，在用别的软件（页面里没有操作）
      idle = { idleSeconds: 0, locked: false }
      await vi.advanceTimersByTimeAsync(AWAY_POLL_MS)
      expect(changes).toEqual([true, false])

      // 在用了：又回到 30 秒一问
      const calls = bridge.getIdle.mock.calls.length
      await vi.advanceTimersByTimeAsync(IDLE_POLL_MS - 1000)
      expect(bridge.getIdle.mock.calls.length).toBe(calls)
      await vi.advanceTimersByTimeAsync(1000)
      expect(bridge.getIdle.mock.calls.length).toBe(calls + 1)
      stop()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('input in the page is active at once, without waiting for the next poll', async () => {
      const bridge = bridgeWith(async () => ({ idleSeconds: 600, locked: false }))
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge })
      await vi.advanceTimersByTimeAsync(0)
      expect(changes).toEqual([true])
      window.dispatchEvent(new Event('pointerdown'))
      expect(changes).toEqual([true, false])
      stop()
    })

    it('falls back to web rules when getIdle returns null', async () => {
      const bridge = bridgeWith(async () => null)
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge })
      await vi.advanceTimersByTimeAsync(0)
      setHidden(true)
      expect(changes).toEqual([true])
      await vi.advanceTimersByTimeAsync(IDLE_POLL_MS * 3)
      expect(bridge.getIdle).toHaveBeenCalledTimes(1)
      stop()
    })

    it('falls back to web rules when getIdle rejects', async () => {
      const bridge = bridgeWith(() => Promise.reject(new Error('no handler')))
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge })
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(AWAY_AFTER_MS)
      expect(changes).toEqual([true])
      stop()
    })

    it('an old shell without getIdle uses web rules', () => {
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: {} as ChatDesktopBridge })
      setHidden(true)
      expect(changes).toEqual([true])
      stop()
    })
  })
})
