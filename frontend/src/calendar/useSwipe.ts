// 手机日历里横着滑一下换一段（一周日期条换周，日 / 3 天的格子换天）
import { useRef, type TouchEvent } from 'react'

/** 手指横着滑了这么远（像素），而且横向比纵向多，才算换一段 */
export const SWIPE_PX = 48

/** 横滑换一段：给外面的元素挂上 onTouchStart / onTouchEnd。竖着滑（滚动）、滑得太短都不算 */
export function useSwipe(onStep: (direction: 1 | -1) => void) {
  const start = useRef<{ x: number; y: number } | null>(null)
  return {
    onTouchStart: (e: TouchEvent) => {
      const p = e.touches[0]
      start.current = e.touches.length === 1 && p ? { x: p.clientX, y: p.clientY } : null
    },
    onTouchEnd: (e: TouchEvent) => {
      const from = start.current
      const p = e.changedTouches[0]
      start.current = null
      if (!from || !p) return
      const dx = p.clientX - from.x
      const dy = p.clientY - from.y
      if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return
      // 手指往左滑是看后面的日子（和 Teams、谷歌日历一样）
      onStep(dx < 0 ? 1 : -1)
    },
  }
}
