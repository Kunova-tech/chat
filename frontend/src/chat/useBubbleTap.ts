import { useCallback, useEffect, useRef } from 'react'

/** 点一下以后等这么久（毫秒）：这段时间里又按下去就是双击，没有才算单击 */
export const DOUBLE_TAP_WAIT_MS = 250

/**
 * 手机上点消息气泡，分出单击和双击。
 * 点了第一下先等一小会儿：又点了同一块就是双击；没有再点才是单击；
 * 接着按下去却不是点（开始滚动、长按、点了别处），两样都不算。
 * 返回的函数在每次点气泡时叫：single 不给就是这一下单独不算什么（只是收起键盘、面板），但还可以是双击的第一下。
 */
export function useBubbleTap() {
  const first = useRef<{ at: number; downAt: number | null; stop: () => void } | null>(null)

  const forget = useCallback(() => {
    first.current?.stop()
    first.current = null
  }, [])
  useEffect(() => forget, [forget])

  const tap = useCallback((single: (() => void) | null, double: () => void) => {
    const before = first.current
    forget()
    // 看第二下是什么时候按下去的，不看什么时候松手
    if (before && (before.downAt ?? performance.now()) - before.at <= DOUBLE_TAP_WAIT_MS) return double()
    const now = { at: performance.now(), downAt: null as number | null, stop: () => {} }
    const onDown = () => {
      // 每次按下都重记：中间滚动过、过了很久再点，看的是最后这一次
      now.downAt = performance.now()
      window.clearTimeout(timer)
    }
    const timer = window.setTimeout(() => {
      forget()
      single?.()
    }, DOUBLE_TAP_WAIT_MS)
    window.addEventListener('pointerdown', onDown, { capture: true, passive: true })
    now.stop = () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', onDown, true)
    }
    first.current = now
  }, [forget])

  return { tap, forget }
}
