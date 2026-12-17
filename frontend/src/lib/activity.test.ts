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

    it('a hidden page gets the same 3 minutes (no input while hidden); coming back is active at once', () => {
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined })
      vi.advanceTimersByTime(60_000)
      setHidden(true)
      // 切走不马上变黄：从最后一次操作算 3 分钟
      expect(changes).toEqual([])
      vi.advanceTimersByTime(AWAY_AFTER_MS - 60_000 - 1000)
      expect(changes).toEqual([])
      vi.advanceTimersByTime(1000)
      expect(changes).toEqual([true])
      // 隐藏期间时间再到也不重复报
      vi.advanceTimersByTime(AWAY_AFTER_MS * 2)
      expect(changes).toEqual([true])
      setHidden(false)
      expect(changes).toEqual([true, false])
      // 回来后重新算 3 分钟
      vi.advanceTimersByTime(AWAY_AFTER_MS)
      expect(changes).toEqual([true, false, true])
      stop()
    })

    it('hidden and back within 3 minutes reports nothing', () => {
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined })
      setHidden(true)
      vi.advanceTimersByTime(AWAY_AFTER_MS - 1000)
      setHidden(false)
      vi.advanceTimersByTime(AWAY_AFTER_MS - 1000)
      expect(changes).toEqual([])
      stop()
    })

    it('starting on a hidden page is not away until 3 minutes pass', () => {
      hidden = true
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined })
      expect(changes).toEqual([])
      vi.advanceTimersByTime(AWAY_AFTER_MS)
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
      await vi.advanceTimersByTimeAsync(AWAY_AFTER_MS)
      expect(changes).toEqual([true])
      expect(bridge.getIdle).toHaveBeenCalledTimes(1)
      stop()
    })

    it('one failed getIdle is not enough to give up; three in a row falls back to web rules', async () => {
      const answers: (DesktopIdle | Error)[] = [
        new Error('busy'),
        { idleSeconds: 600, locked: false },
        new Error('busy'),
        new Error('busy'),
        new Error('busy'),
      ]
      const bridge = bridgeWith(async () => {
        const next = answers.shift() ?? new Error('gone')
        if (next instanceof Error) throw next
        return next
      })
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge })
      await vi.advanceTimersByTimeAsync(0)
      // 第一次出错：还在问外壳
      await vi.advanceTimersByTimeAsync(IDLE_POLL_MS)
      expect(bridge.getIdle).toHaveBeenCalledTimes(2)
      expect(changes).toEqual([true])
      // 成功一次后计数清零；接着连着 3 次出错（离开时 5 秒一问）才改用网页规则
      await vi.advanceTimersByTimeAsync(AWAY_POLL_MS * 3)
      expect(bridge.getIdle).toHaveBeenCalledTimes(5)
      await vi.advanceTimersByTimeAsync(IDLE_POLL_MS * 3)
      expect(bridge.getIdle).toHaveBeenCalledTimes(5)
      // 网页规则：动一下马上在用，3 分钟不动又离开
      window.dispatchEvent(new Event('pointerdown'))
      expect(changes).toEqual([true, false])
      await vi.advanceTimersByTimeAsync(AWAY_AFTER_MS)
      expect(changes).toEqual([true, false, true])
      stop()
    })

    it('an idle answer computed before an input in the page does not turn away again', async () => {
      let answer: (idle: DesktopIdle) => void = () => {}
      const bridge = bridgeWith(() => new Promise<DesktopIdle>((resolve) => (answer = resolve)))
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge })
      answer({ idleSeconds: 600, locked: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(changes).toEqual([true])

      // 下一次问出去了，还没回；这时人在页面里动了
      await vi.advanceTimersByTimeAsync(AWAY_POLL_MS)
      window.dispatchEvent(new Event('keydown'))
      expect(changes).toEqual([true, false])
      // 外壳的答案是动之前算的：作废
      answer({ idleSeconds: 605, locked: false })
      await vi.advanceTimersByTimeAsync(0)
      expect(changes).toEqual([true, false])
      stop()
    })

    it('an old shell without getIdle uses web rules', () => {
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: {} as ChatDesktopBridge })
      vi.advanceTimersByTime(AWAY_AFTER_MS)
      expect(changes).toEqual([true])
      stop()
    })
  })

  describe('busy: in a call or a video playing counts as in use', () => {
    it('web: no input for 3 minutes during a call stays active; after the call the 3 minutes start again', () => {
      let inCall = true
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined, busy: () => inCall })
      vi.advanceTimersByTime(AWAY_AFTER_MS * 3)
      expect(changes).toEqual([])
      inCall = false
      vi.advanceTimersByTime(AWAY_AFTER_MS)
      expect(changes).toEqual([true])
      stop()
    })

    it('web: already away, a call starting without page input turns active within ~5 s', () => {
      let inCall = false
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined, busy: () => inCall })
      vi.advanceTimersByTime(AWAY_AFTER_MS)
      expect(changes).toEqual([true])
      inCall = true
      vi.advanceTimersByTime(AWAY_POLL_MS)
      expect(changes).toEqual([true, false])
      stop()
    })

    it('web: a playing video on the page counts as in use', () => {
      const video = document.createElement('video')
      Object.defineProperty(video, 'paused', { get: () => false })
      Object.defineProperty(video, 'readyState', { get: () => 4 })
      document.body.append(video)
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge: undefined })
      vi.advanceTimersByTime(AWAY_AFTER_MS * 2)
      expect(changes).toEqual([])
      video.remove()
      vi.advanceTimersByTime(AWAY_AFTER_MS)
      expect(changes).toEqual([true])
      stop()
    })

    it('desktop: system idle over 3 minutes during a call is not away', async () => {
      const bridge = bridgeWith(async () => ({ idleSeconds: 600, locked: false }))
      const changes: boolean[] = []
      const stop = watchActivity((away) => changes.push(away), { bridge, busy: () => true })
      await vi.advanceTimersByTimeAsync(IDLE_POLL_MS * 3)
      expect(changes).toEqual([])
      stop()
    })
  })
})
