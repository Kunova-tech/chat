import { useCallback, useEffect, useRef, type MouseEvent, type TouchEvent } from 'react'
import { fromMouse, within } from '../lib/pointer'
import { LONG_PRESS_MS, LONG_PRESS_SLOP } from './useLongPress'

/** 点一下以后等这么久（毫秒）：手指抬起后这段时间里又按下去就可能是双击，没有才算单击 */
export const DOUBLE_TAP_WAIT_MS = 250
/** 双击以后，这段时间里才到的 click 是那两下带出来的，不算 */
const LATE_CLICK_MS = 500
/** 气泡里自己有用处的东西，点它们做它们自己的事 */
export const TAP_OWNERS = 'button, a, input, audio, video'
/** 点了会打开的：图片、视频、圆形视频消息、贴纸、文件（音频卡片的播放键不算）。它们也能双击，所以要等一下才打开 */
const OPENERS = '.attachment-image, .attachment-video-open, .round-video-button, .msg-sticker, a.attachment-file, .attachment-file-open'

/** 这一下归它自己管（链接、播放键……），不看是不是双击 */
const ownTap = (target: Element) => !!target.closest(TAP_OWNERS) && !target.closest(OPENERS)

/**
 * 手机上点消息气泡，分出单击和双击。
 * 双击只看手指按下、抬起，不等 click：iPhone 上连点两下，click 可能晚到、只来一个，甚至一个都不来。
 * 单击还是看 click（tap），等一小会儿没有再按下去才算；接着按下去却不是点（开始滚动、长按、点了别处），两样都不算。
 */
export function useBubbleTap(onDouble: (bubble: HTMLElement, y: number) => void) {
  const timer = useRef<number | undefined>(undefined)
  /** 现在按着的这一下；动了、多指、按在按钮上就不是点 */
  const press = useRef<{ at: number; y: number; x: number; second: boolean } | null>(null)
  const lifted = useRef(-Infinity)
  const doubled = useRef(-Infinity)

  // 单击在等的时候按到哪里都算（点了别处、去滚动了）：不弹了
  const cancelSingle = useCallback(function cancel() {
    window.clearTimeout(timer.current)
    window.removeEventListener('pointerdown', cancel, true)
  }, [])
  useEffect(() => cancelSingle, [cancelSingle])

  const onTouchStart = (e: TouchEvent<HTMLElement>) => {
    cancelSingle()
    const now = performance.now()
    const second = now - lifted.current < DOUBLE_TAP_WAIT_MS
    lifted.current = -Infinity
    press.current = null
    if (e.touches.length !== 1 || !within(e.currentTarget, e.target) || ownTap(e.target as Element)) return
    press.current = { at: now, x: e.touches[0].clientX, y: e.touches[0].clientY, second }
  }

  const onTouchMove = (e: TouchEvent<HTMLElement>) => {
    const from = press.current
    const to = e.touches[0]
    if (from && to && Math.hypot(to.clientX - from.x, to.clientY - from.y) > LONG_PRESS_SLOP) press.current = null
  }

  const onTouchEnd = (e: TouchEvent<HTMLElement>) => {
    const tapped = press.current
    press.current = null
    const now = performance.now()
    if (!tapped || now - tapped.at >= LONG_PRESS_MS) return
    if (!tapped.second) {
      lifted.current = now
      return
    }
    doubled.current = now
    onDouble(e.currentTarget, tapped.y)
  }

  const onTouchCancel = () => {
    press.current = null
  }

  /** 来了一个 click：确定不是双击才叫 single */
  const tap = useCallback((single: () => void) => {
    cancelSingle()
    // 双击带出来的；或者第一下的 click 来晚了，第二下已经按着
    if (performance.now() - doubled.current < LATE_CLICK_MS || press.current) return
    timer.current = window.setTimeout(() => {
      cancelSingle()
      single()
    }, DOUBLE_TAP_WAIT_MS)
    window.addEventListener('pointerdown', cancelSingle, { capture: true, passive: true })
  }, [cancelSingle])

  // 正在把等过的那一下交还给图片、文件：别再接住
  const passing = useRef(false)
  /** 手指点在图片、视频、贴纸、文件上：先接住，确定不是双击再替它点一下 */
  const onClickCapture = (e: MouseEvent<HTMLElement>) => {
    // 键盘、读屏的点击 detail 是 0，照常马上打开
    if (passing.current || e.detail === 0 || fromMouse(e) || !within(e.currentTarget, e.target)) return
    const opener = (e.target as Element).closest<HTMLElement>(OPENERS)
    if (!opener) return
    e.preventDefault()
    e.stopPropagation()
    tap(() => {
      passing.current = true
      opener.click()
      passing.current = false
    })
  }

  return { tap, onClickCapture, touch: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel } }
}
