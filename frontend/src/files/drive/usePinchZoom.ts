import { useEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'

const apart = (e: TouchEvent) =>
  Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY)

/**
 * 手机上两指放大：捏的时候先把画好的整块放大（不重画，跟手），松手才叫 onZoom 按新的大小重画。
 * 两指中间那一点一直停在手指下面。scroller 是能滚的那一层，它的第一个子元素是内容
 */
export function usePinchZoom(scroller: RefObject<HTMLElement | null>, ready: boolean, zoom: number, limits: [number, number],
  onZoom: (zoom: number) => void) {
  const latest = useRef({ zoom, onZoom })
  useEffect(() => {
    latest.current = { zoom, onZoom }
  })
  const [min, max] = limits
  useEffect(() => {
    const el = scroller.current
    if (!el || !ready) return
    let from: { distance: number; x: number; y: number; left: number; top: number; k: number } | null = null
    const content = () => el.firstElementChild as HTMLElement | null
    const keep = () => {
      if (!from) return
      el.scrollLeft = (from.left + from.x) * from.k - from.x
      el.scrollTop = (from.top + from.y) * from.k - from.y
    }
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 2) return
      const box = el.getBoundingClientRect()
      from = {
        distance: apart(e),
        x: (e.touches[0].clientX + e.touches[1].clientX) / 2 - box.left,
        y: (e.touches[0].clientY + e.touches[1].clientY) / 2 - box.top,
        left: el.scrollLeft, top: el.scrollTop, k: 1,
      }
    }
    const move = (e: TouchEvent) => {
      if (!from || e.touches.length !== 2) return
      e.preventDefault()
      const now = latest.current.zoom
      from.k = Math.min(max / now, Math.max(min / now, apart(e) / Math.max(1, from.distance)))
      content()?.style.setProperty('zoom', String(from.k))
      keep()
    }
    const end = () => {
      if (!from) return
      const { k } = from
      if (k !== 1) flushSync(() => latest.current.onZoom(latest.current.zoom * k))
      content()?.style.removeProperty('zoom')
      keep()
      from = null
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [scroller, ready, min, max])
}
