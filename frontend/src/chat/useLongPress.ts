import { useCallback, useEffect, useRef, type MouseEvent, type TouchEvent } from 'react'

/** 按住不动多久算长按（毫秒） */
export const LONG_PRESS_MS = 400
/** 手指离开起点超过这么远（像素）就是在滚动，不是长按 */
export const LONG_PRESS_SLOP = 10

/**
 * 手机上长按一块地方：按住约 400 毫秒、手指移动不超过 10 像素才触发 onLongPress。
 * 手指一动超过 10 像素（在滚动）、提前松手、多指，都取消，所以不会和滚动冲突。
 * 返回要挂到元素上的事件。长按触发之后松手会跟一个 click，由 onClickCapture 吞掉，免得点中里面的按钮或链接。
 */
export function useLongPress(onLongPress: () => void, enabled = true) {
  const timer = useRef<number | undefined>(undefined)
  const start = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)
  const latest = useRef(onLongPress)
  useEffect(() => {
    latest.current = onLongPress
  })

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current)
    start.current = null
  }, [])
  useEffect(() => cancel, [cancel])

  const onTouchStart = (e: TouchEvent) => {
    cancel()
    fired.current = false
    if (!enabled || e.touches.length !== 1) return
    start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
    timer.current = window.setTimeout(() => {
      start.current = null
      fired.current = true
      latest.current()
    }, LONG_PRESS_MS)
  }
  const onTouchMove = (e: TouchEvent) => {
    const from = start.current
    const now = e.touches[0]
    if (!from || !now) return
    if (Math.hypot(now.clientX - from.x, now.clientY - from.y) > LONG_PRESS_SLOP) cancel()
  }
  const onTouchEnd = () => {
    cancel()
    // 松手后紧跟的那个 click 要吞掉；万一没有跟来，过一会儿也要放开，不能吞掉以后的鼠标点击
    if (fired.current) window.setTimeout(() => (fired.current = false), LONG_PRESS_MS)
  }
  const onClickCapture = (e: MouseEvent) => {
    if (!fired.current) return
    fired.current = false
    e.preventDefault()
    e.stopPropagation()
  }
  // 安卓长按会弹系统的「选择文字」菜单，盖在我们的面板上：长按已经有自己的面板，不要系统的
  const onContextMenu = (e: MouseEvent) => {
    if (enabled) e.preventDefault()
  }

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: onTouchEnd, onClickCapture, onContextMenu }
}
